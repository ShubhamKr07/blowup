
import argparse
import json
import time
import httpx
from pathlib import Path
from urllib.parse import urljoin

from raw_response_model import extract_rows, write_csv


URL = "https://api2.grofers.com/v1/layout/search"
GEOCODE_URL = "https://nominatim.openstreetmap.org/search"

HEADERS = {
    "host_app": "blinkit",
    "version_name": "18.44.0",
    "app_client": "consumer_android",
    "app_version": "80180440",
    "version_code": "80180440",
    "qd_sdk_request": "true",
    "device_foldable": "false",
    "app_flavor": "beta",
    "qd_sdk_version": "1",
    "rn_bundle_version": "1009002001",
    "app_api_version": "35",
    "x-app-theme": "default",
    "x-accessibility-voice-over-enabled": "0",
    "accept": "application/json",
    "screen_density": "580px",
    "screen_density_num": "1.375",
    "cpu-level": "LOW",
    "memory-level": "LOW",
    "storage-level": "HIGH",
    "network-level": "EXCELLENT",
    "battery-level": "EXCELLENT",
    "thermal-level": "UNKNOWN",
    "x-app-appearance": "LIGHT",
    "x-system-appearance": "LIGHT",
    "is_accessibility_enabled": "false",
    "lat": "29.919595",
    "lon": "73.867463",
    "x-zomato-installed": "false",
    "x-rider-installed": "false",
    "x-bistro-installed": "false",
    "x-district-installed": "false",
    "screen-width": "414.54544",
    "screen-height": "822.5455",
    "entry_source": "default",
    "content-type": "application/json; charset=UTF-8",
    "user-agent": (
        "com.grofers.customerapp/280180440 "
        "(Linux; U; Android 15; en_US; Phone; "
        "Build/AP3A.241105.008; Cronet/158.0.8127.36)"
    ),
    "priority": "u=1, i",
}

def headers_for_location(location):
    headers = HEADERS.copy()
    if location:
        headers["lat"] = str(location[0])
        headers["lon"] = str(location[1])
    return headers


def coordinates_for_pin(pin_code, city="", region=""):
    """Resolve an Indian PIN code to an approximate OSM location."""
    if not pin_code.isdigit() or len(pin_code) != 6:
        raise ValueError("Indian PIN code must contain exactly 6 digits")

    cache_path = Path(__file__).parent / "pin_geocode_cache.json"
    cache_key = "|".join((pin_code, city.strip().lower(), region.strip().lower()))
    try:
        cache = json.loads(cache_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        cache = {}
    if cache_key in cache:
        cached = cache[cache_key]
        return float(cached["lat"]), float(cached["lon"])

    query = {
        "postalcode": pin_code,
        "country": "India",
        "countrycodes": "in",
        "format": "jsonv2",
        "limit": 1,
    }
    if city:
        query["city"] = city
    if region:
        query["state"] = region

    with httpx.Client(
        timeout=20,
        follow_redirects=True,
        headers={"User-Agent": "blinkit-httpx-search/1.0 (PIN geocoding)"},
    ) as client:
        result = client.get(GEOCODE_URL, params=query)
        result.raise_for_status()
        matches = result.json()

    if not matches:
        raise ValueError(f"Could not find coordinates for PIN code {pin_code}")
    location = float(matches[0]["lat"]), float(matches[0]["lon"])
    cache[cache_key] = {"lat": location[0], "lon": location[1]}
    cache_path.write_text(json.dumps(cache, indent=2), encoding="utf-8")
    return location


def search(query, location=None):
    params = {
        "q": query,
        "search_type": "type_to_search",
        "should_send_session_context": "true",
    }

    body = {
        "search_string": query,
        "search_type": "type_to_search",
        "session_context": json.dumps({
            "searched_entities": [{
                "search_query": query,
                "entity": {
                    "id": 242,
                    "type": "keyterm",
                    "name": "atta",
                },
                "last_searched_at": int(time.time()),
            }]
        }, separators=(",", ":")),
    }

    with httpx.Client(
        timeout=30,
        follow_redirects=True,
        trust_env=True,
    ) as client:
        response = client.post(
            URL,
            params=params,
            headers=headers_for_location(location),
            json=body,
        )

    print("Status:", response.status_code)
    print("Server:", response.headers.get("server"))
    print("CF-Ray:", response.headers.get("cf-ray"))
    print("Response:", response.text[:2000])

    out = Path(__file__).parent / (
            f"response_{query.replace(' ', '_')}.json"
        )
    try:
        data = response.json()
        out.write_text(
            json.dumps(data, indent=2, ensure_ascii=False),
            encoding="utf-8",
        )
    except ValueError:
        out = out.with_suffix(".txt")
        out.write_text(response.text, encoding="utf-8")

    print("\nSaved:", out)
    return response


def fetch_next_page(client, response_data, location=None):
    """Fetch the next page using pagination.next_url and postback_params."""
    # Blinkit's response wraps layout fields, including pagination, in
    # `response`; postback_params stays at the top level.
    layout = response_data.get("response", response_data)
    next_url = layout.get("pagination", {}).get("next_url")
    if not next_url:
        raise ValueError("Response does not contain pagination.next_url")

    postback_params = response_data.get("postback_params")
    if not isinstance(postback_params, dict):
        raise ValueError("Response does not contain a postback_params object")

    return client.post(
        urljoin(URL, next_url),
        headers=headers_for_location(location),
        json=postback_params,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description="Search Blinkit, fetch up to N pages, and export combined product data."
    )
    parser.add_argument("query", nargs="?", default="aata")
    parser.add_argument(
        "--max-pages", type=int, default=5,
        help="Maximum pages to fetch, including the first page (default: 5).",
    )
    parser.add_argument("--region", default="")
    parser.add_argument("--city", default="")
    parser.add_argument("--pin-code", default="")
    parser.add_argument("--area", default="")
    parser.add_argument("--lat", type=float, help="Override latitude; use with --lon.")
    parser.add_argument("--lon", type=float, help="Override longitude; use with --lat.")
    args = parser.parse_args()
    query = args.query
    if args.max_pages < 1:
        parser.error("--max-pages must be at least 1")

    if bool(args.lat is not None) != bool(args.lon is not None):
        parser.error("--lat and --lon must be provided together")
    if args.lat is not None:
        location = (args.lat, args.lon)
    elif args.pin_code:
        try:
            location = coordinates_for_pin(args.pin_code, args.city, args.region)
        except (ValueError, httpx.HTTPError) as exc:
            raise SystemExit(f"PIN code geocoding failed: {exc}")
    else:
        location = None

    if location:
        print(f"Using location: lat={location[0]}, lon={location[1]}")
        if args.pin_code and args.lat is None:
            print("Geocoding: © OpenStreetMap contributors; PIN coordinates are approximate.")

    pages = []
    response = search(query, location)
    if not response.is_success:
        raise SystemExit(f"Initial search failed with HTTP {response.status_code}")
    try:
        page_data = response.json()
    except ValueError as exc:
        raise SystemExit(f"Initial response was not JSON: {exc}")
    pages.append(page_data)

    with httpx.Client(timeout=30, follow_redirects=True, trust_env=True) as client:
        while len(pages) < args.max_pages:
            try:
                next_response = fetch_next_page(client, pages[-1], location)
            except ValueError as exc:
                print(f"Stopping pagination: {exc}")
                break
            print(f"\n--- PAGE {len(pages) + 1} ---")
            print("Status:", next_response.status_code)
            print("URL:", next_response.url)
            if not next_response.is_success:
                print("Page request failed:", next_response.text[:1000])
                break
            try:
                next_data = next_response.json()
            except ValueError:
                print("Page response was not JSON; stopping pagination.")
                break
            pages.append(next_data)
            print("Fetched page", len(pages))

    safe_query = query.replace(" ", "_")
    raw_out = Path(__file__).parent / f"response_{safe_query}_all_pages.json"
    raw_out.write_text(
        json.dumps(pages, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    combined_rows = []
    for page in pages:
        combined_rows.extend(extract_rows(
            page,
            query,
            region=args.region,
            city=args.city,
            pin_code=args.pin_code,
            area=args.area,
        ))
    csv_out = Path(__file__).parent / f"response_{safe_query}_all_pages.csv"
    write_csv(combined_rows, csv_out)
    print(f"\nFetched {len(pages)} page(s); combined {len(combined_rows)} product rows.")
    print("Raw responses:", raw_out)
    print("Meaningful CSV:", csv_out)
