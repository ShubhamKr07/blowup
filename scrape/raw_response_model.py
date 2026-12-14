"""Flatten a Blinkit search raw response into the supplied audit columns.

Usage:
    python raw_response_model.py response_aata.json --keyword aata

Unknown fields (region, city, PIN code, area, screenshot, etc.) are left blank
so they can be supplied by the caller rather than guessed from the response.
"""

import argparse
import csv
import json
from datetime import datetime
from pathlib import Path


COLUMNS = [
    "Timestamp", "Source", "Keyword", "Region", "City", "PIN code",
    "Platform", "Category", "Area", "Slot", "Product", "Size",
    "Selling price (Rs)", "MRP (Rs)", "Sponsored? (Y/N)",
    "In stock? (Y/N)", "Brand", "Matched alias", "Read", "Notes",
    "Screenshot", "Run ID", "Check key",
    "Product ID", "Merchant/store ID", "Merchant type", "ETA identifier",
    "Product type", "Category L0", "Category L1", "Category L2",
    "Rating", "Offer", "Offer type", "Discount (Rs)",
    "Discount (%)", "Inventory units", "Inventory limit", "Inventory text",
    "Currency", "Badge", "Product state", "Ad type", "Ad campaign ID",
    "Ad subcampaign ID", "Ad cost ID", "Ad asset ID", "Widget type",
    "Widget variation", "Product highlights ID", "Search result reason",
]


def _walk(value):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk(child)


def _yes_no(value):
    if value is True:
        return "Y"
    if value is False:
        return "N"
    return ""


def extract_rows(raw, keyword, *, region="", city="", pin_code="", area="",
                 timestamp=None, source="App", platform="Blinkit"):
    """Return audit rows from product widget tracking metadata."""
    timestamp = timestamp or datetime.now().astimezone().strftime("%Y-%m-%d %H:%M:%S")
    rows = []
    for node in _walk(raw):
        meta = node.get("widget_meta")
        if not isinstance(meta, dict) or not meta.get("product_id"):
            continue

        state = str(meta.get("state", "")).lower()
        product_state = str(meta.get("product_state", "")).upper()
        position = meta.get("product_position", "")
        sponsored = "Y" if product_state == "AD_PRODUCT" else "N" if product_state else ""
        in_stock = "Y" if state == "available" else "N" if state else ""
        run_id = ""
        check_key = ""
        if pin_code and position != "":
            run_id = timestamp[:16]
            check_key = f"{timestamp[:16]}|{platform}|{pin_code}|{position}"

        price = meta.get("price")
        mrp = meta.get("mrp")
        discount = ""
        discount_pct = ""
        if isinstance(price, (int, float)) and isinstance(mrp, (int, float)):
            discount = round(mrp - price, 2)
            discount_pct = round((mrp - price) * 100 / mrp, 2) if mrp else ""

        rows.append({
            "Timestamp": timestamp,
            "Source": source,
            "Keyword": keyword,
            "Region": region,
            "City": city,
            "PIN code": pin_code,
            "Platform": platform,
            "Category": meta.get("l0_category") or meta.get("l1_category") or "",
            "Area": area,
            "Slot": position,
            "Product": meta.get("name") or meta.get("widget_title") or "",
            "Size": meta.get("primary_unit_of_measure") or meta.get("secondary_unit_of_measure") or "",
            "Selling price (Rs)": meta.get("price", ""),
            "MRP (Rs)": meta.get("mrp", ""),
            "Sponsored? (Y/N)": sponsored,
            "In stock? (Y/N)": in_stock,
            "Brand": meta.get("brand", ""),
            "Matched alias": "",
            "Read": "Complete" if meta.get("name") and meta.get("price") is not None else "Partial",
            "Notes": "",
            "Screenshot": "",
            "Run ID": run_id,
            "Check key": check_key,
            "Product ID": meta.get("product_id", ""),
            # The response exposes merchant_id, but does not establish whether
            # it is a store, seller, or fulfillment partner identifier.
            "Merchant/store ID": meta.get("merchant_id", ""),
            "Merchant type": meta.get("merchant_type", ""),
            "ETA identifier": meta.get("eta_identifier", ""),
            "Product type": meta.get("ptype", ""),
            "Category L0": meta.get("l0_category", ""),
            "Category L1": meta.get("l1_category", ""),
            "Category L2": meta.get("l2_category", ""),
            "Rating": meta.get("rating", ""),
            "Offer": meta.get("offer", ""),
            "Offer type": meta.get("product_offers", ""),
            "Discount (Rs)": discount,
            "Discount (%)": discount_pct,
            "Inventory units": meta.get("inventory", ""),
            "Inventory limit": meta.get("inventory_limit", ""),
            "Inventory text": meta.get("inventory_text", ""),
            "Currency": meta.get("currency", ""),
            "Badge": meta.get("badge", ""),
            "Product state": meta.get("product_state", ""),
            "Ad type": meta.get("ads_type", ""),
            "Ad campaign ID": meta.get("ads_campaign_id", ""),
            "Ad subcampaign ID": meta.get("ads_subcampaign_id", ""),
            "Ad cost ID": meta.get("ads_cost_id", ""),
            "Ad asset ID": meta.get("ads_asset_type_id", ""),
            "Widget type": meta.get("widget_name", ""),
            "Widget variation": meta.get("widget_variation_id", ""),
            "Product highlights ID": meta.get("product_highlights", ""),
            "Search result reason": meta.get("reason", ""),
        })
    return rows


def write_csv(rows, output_path):
    with Path(output_path).open("w", newline="", encoding="utf-8-sig") as output:
        writer = csv.DictWriter(output, fieldnames=COLUMNS, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("raw_response", type=Path)
    parser.add_argument("--keyword", required=True)
    parser.add_argument("--region", default="")
    parser.add_argument("--city", default="")
    parser.add_argument("--pin-code", default="")
    parser.add_argument("--area", default="")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()

    raw = json.loads(args.raw_response.read_text(encoding="utf-8"))
    rows = extract_rows(
        raw, args.keyword, region=args.region, city=args.city,
        pin_code=args.pin_code, area=args.area,
    )
    output = args.output or args.raw_response.with_name(
        f"{args.raw_response.stem}_meaningful.csv"
    )
    write_csv(rows, output)
    print(f"Wrote {len(rows)} product rows to {output}")


if __name__ == "__main__":
    main()
