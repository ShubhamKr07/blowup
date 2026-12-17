"""Flatten a Blinkit search raw response into the supplied audit columns.

Usage:
    python raw_response_model.py response_aata.json --keyword aata

Unknown fields (region, city, PIN code, area, screenshot, etc.) are left blank
so they can be supplied by the caller rather than guessed from the response.
"""

import argparse
import csv
import json
import math
from datetime import datetime
from pathlib import Path


# One entry per column, in CSV order: sheet header -> (Supabase results column, type).
# COLUMNS is its key list, so the CSV, the JSON and the database never drift (spec 2026-12-18 section 3).
DB_COLUMNS = {
    "Timestamp": ("observed_at", "timestamptz"),
    "Source": ("source", "text"),
    "Keyword": ("keyword", "text"),
    "Region": ("region", "text"),
    "City": ("city", "text"),
    "PIN code": ("pin_code", "text"),
    "Platform": ("platform", "text"),
    "Category": ("category", "text"),
    "Area": ("area", "text"),
    "Slot": ("slot", "int"),
    "Product": ("product", "text"),
    "Size": ("size", "text"),
    "Selling price (Rs)": ("selling_price_rs", "numeric"),
    "MRP (Rs)": ("mrp_rs", "numeric"),
    "Sponsored? (Y/N)": ("sponsored", "bool"),
    "In stock? (Y/N)": ("in_stock", "bool"),
    "Brand": ("brand", "text"),
    "Matched alias": ("matched_alias", "text"),
    "Read": ("read", "text"),
    "Notes": ("notes", "text"),
    "Screenshot": ("screenshot", "text"),
    "Run ID": ("run_id", "text"),
    "Check key": ("check_key", "text"),
    "Product ID": ("product_id", "text"),
    "Merchant/store ID": ("merchant_store_id", "text"),
    "Merchant type": ("merchant_type", "text"),
    "ETA identifier": ("eta_identifier", "text"),
    "Product type": ("product_type", "text"),
    "Category L0": ("category_l0", "text"),
    "Category L1": ("category_l1", "text"),
    "Category L2": ("category_l2", "text"),
    "Rating": ("rating", "numeric"),
    "Offer": ("offer", "text"),
    "Offer type": ("offer_type", "text"),
    "Discount (Rs)": ("discount_rs", "numeric"),
    "Discount (%)": ("discount_pct", "numeric"),
    "Inventory units": ("inventory_units", "int"),
    "Inventory limit": ("inventory_limit", "int"),
    "Inventory text": ("inventory_text", "text"),
    "Currency": ("currency", "text"),
    "Badge": ("badge", "text"),
    "Product state": ("product_state", "text"),
    "Ad type": ("ad_type", "text"),
    "Ad campaign ID": ("ad_campaign_id", "text"),
    "Ad subcampaign ID": ("ad_subcampaign_id", "text"),
    "Ad cost ID": ("ad_cost_id", "text"),
    "Ad asset ID": ("ad_asset_id", "text"),
    "Widget type": ("widget_type", "text"),
    "Widget variation": ("widget_variation", "text"),
    "Product highlights ID": ("product_highlights_id", "text"),
    "Search result reason": ("search_result_reason", "text"),
}
COLUMNS = list(DB_COLUMNS)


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


def _to_db(value, kind):
    """One non-empty cell as its database type; raises ValueError, KeyError or TypeError if it does not fit."""
    if kind == "text":
        return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    if kind == "bool":
        return {"Y": True, "N": False}[str(value).strip().upper()]
    if kind == "timestamptz":  # the extractor writes India time with no zone: say so, so the database never guesses
        return datetime.strptime(str(value).strip(), "%Y-%m-%d %H:%M:%S").isoformat() + "+05:30"
    number = float(value)
    if not math.isfinite(number) or (kind == "int" and not number.is_integer()):
        raise ValueError(value)
    if kind == "int":
        return int(number)
    return value if isinstance(value, (int, float)) else number


def db_row(row):
    """(row for the Supabase results table, headers whose cells did not fit their type and were sent as null).
    Empty cells become null."""
    out, bad = {}, []
    for header, (name, kind) in DB_COLUMNS.items():
        value = row.get(header)
        if value is None or value == "":
            out[name] = None
            continue
        try:
            out[name] = _to_db(value, kind)
        except (ValueError, KeyError, TypeError):
            out[name] = None
            bad.append(header)
    return out, bad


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
