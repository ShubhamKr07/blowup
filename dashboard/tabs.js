'use strict';
// The five read-only tabs. Each renderer gets the empty panel and fills it with chart cards; every card loads its
// own data, so one failing function shows its message there and the rest keep working.

(() => {
  const { el, card, grid, rpcCached, f, getKpis, getSos, fmtInt, fmtPct, foldTop } = window.Dash;
  const C = window.Charts;
  const hl = () => window.Dash.state.highlight;
  const SOS_SUMS = ['slots', 'organic_slots', 'paid_slots', 'total_slots', 'sos', 'organic_sos', 'paid_sos', 'weighted_sos'];

  const rpcF = (name, extra = {}) => rpcCached(name, { f: f(), ...extra });
  // The trend is per ISO week (points at the week's end) when the range is longer than 31 days; a cycle is about 18 days.
  const isWeekly = () => { const s = window.Dash.state; return s.preset !== 'cycle' && window.Dash.daysBetween(s.from, s.to) > 31; };

  // ---- Overview ----

  // Count tiles show no change (the keyword rotation, not the market, drives them). The two shares are keyword-balanced;
  // their change is like for like, on the keyword x PIN pairs searched in both periods (spec 4.4a).
  function kpiTiles(parent) {
    const defs = [
      { label: 'Searches', cur: 'searches', fmt: fmtInt },
      { label: 'Slots', cur: 'slots', fmt: fmtInt },
      { label: 'Brands', cur: 'brands', fmt: fmtInt },
      { label: 'Paid share of top N', cur: 'paid_share', fmt: fmtPct, lfl: ['lfl_paid_share', 'lfl_paid_share_prev'] },
      { label: 'Express share', cur: 'express_share', fmt: fmtPct, lfl: ['lfl_express_share', 'lfl_express_share_prev'] },
    ];
    const box = el('section', { className: 'kpis' });
    const info = el('p', { className: 'def wide', hidden: true, textContent: window.METRIC_DEFS.kpis });
    const coverage = el('p', { className: 'coverage wide', textContent: window.Dash.comparisonText(window.Dash.state) });
    const tiles = defs.map((d) => {
      const value = el('div', { className: 'value', textContent: '…' });
      const delta = el('div', { className: 'delta' });
      const label = el('div', { className: 'label' }, d.label + ' ',
        window.Dash.infoButton(info));
      box.append(el('div', { className: 'tile' }, label, value, delta));
      return { d, value, delta };
    });
    parent.append(box, coverage, info);
    getKpis().then((k) => {
      coverage.textContent = window.Dash.headerComparison(window.Dash.state, k);
      for (const { d, value, delta } of tiles) {
        value.textContent = k.searches === 0 ? '–' : d.fmt(k[d.cur]);
        if (k.searches === 0) delta.textContent = 'No searches in this range';
        else if (!d.lfl) delta.textContent = '';
        else {
          const change = window.Dash.lflDelta(k[d.lfl[0]], k[d.lfl[1]]);
          delta.textContent = change.text + (change.dir === 'none' ? '' : ' vs previous, like for like');
        }
      }
    }).catch((err) => {
      if (window.Dash.classifyError(err) === 'auth') return window.Dash.sessionLost();
      tiles.forEach(({ value, delta }) => { value.textContent = '–'; delta.textContent = window.Dash.errorText(err); });
    });
  }

  window.Dash.tabs.overview = (panel) => {
    const g = grid(panel);
    kpiTiles(g);

    card(g, { id: 'sos_by_brand', title: 'Share of search by brand', columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'organic_slots', label: 'Organic slots', fmt: 'int' },
      { key: 'paid_slots', label: 'Paid slots', fmt: 'int' }, { key: 'total_slots', label: 'All slots', fmt: 'int' },
      { key: 'keywords', label: 'Keywords averaged', fmt: 'int' }, { key: 'sos', label: 'SoS', fmt: 'pct' }, { key: 'organic_sos', label: 'Organic SoS', fmt: 'pct' },
      { key: 'paid_sos', label: 'Paid SoS', fmt: 'pct' }, { key: 'weighted_sos', label: 'Weighted SoS', fmt: 'pct' }],
      option: (rows) => C.sosBarOption(rows, { highlight: hl() }), height: (rows) => C.barHeight(rows.length),
    }).show(getSos().then((rows) => {
      const total = rows.length ? Number(rows[0].total_slots) : 0, keywords = rows.length ? Number(rows[0].keywords) : 0;
      return foldTop(rows, 12, SOS_SUMS, hl()).map((r) => ({ ...r, total_slots: total, keywords }));
    }));

    card(g, { id: 'sos_by_region', title: 'Share of search by brand and region', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'place', label: 'Region or PIN' }, { key: 'slots', label: 'Slots', fmt: 'int' },
      { key: 'place_slots', label: 'Slots there', fmt: 'int' }, { key: 'keywords', label: 'Keywords averaged', fmt: 'int' },
      { key: 'sos', label: 'SoS', fmt: 'pct' }],
      option: (rows) => C.sosHeatmapOption(rows, { highlight: hl() }), height: () => 420,
    }).show(rpcF('m_sos_by_region'));

    card(g, { id: 'sos_trend', title: 'Share of search over time', half: true, columns: [
      { key: 'period', label: 'Day, or week ending' }, { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots read', fmt: 'int' },
      { key: 'period_slots', label: 'All slots read', fmt: 'int' }, { key: 'keywords_covered', label: 'Keywords covered', fmt: 'int' },
      { key: 'sos', label: 'SoS', fmt: 'pct' }],
      option: (rows) => C.trendOption(rows, { highlight: hl(), weekly: isWeekly() }),
      height: () => 420,
    }).show(getSos().then((sos) => {
      const names = sos.slice(0, 5).map((r) => r.brand);
      if (hl() && !names.includes(hl())) names.push(hl());
      return names.length ? rpcF('m_sos_trend', { brands: names }) : [];
    }));
  };

  // ---- Ad pressure ----

  window.Dash.tabs.adpressure = (panel) => {
    const g = grid(panel);

    card(g, { id: 'ad_pressure_by_keyword', title: 'Paid share of top N by keyword', withTable: true, columns: [
      { key: 'keyword', label: 'Keyword' }, { key: 'category', label: 'Category' }, { key: 'searches', label: 'Searches', fmt: 'int' },
      { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'paid_slots', label: 'Paid slots', fmt: 'int' },
      { key: 'paid_share', label: 'Paid share', fmt: 'pct' }, { key: 'paid_first_searches', label: 'Paid #1 searches', fmt: 'int' },
      { key: 'paid_first_rate', label: 'Paid #1 rate', fmt: 'pct' }],
      option: (rows) => C.paidByKeywordOption(rows), height: (rows) => C.barHeight(Math.min(rows.length, 30)),
    }).show(rpcF('m_ad_pressure_by_keyword').then((rows) => rows.slice(0, 30)));

    card(g, { id: 'paid_by_brand', title: 'Top ad buyers: share of paid slots', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'paid_slots', label: 'Paid slots', fmt: 'int' },
      { key: 'all_paid_slots', label: 'All paid slots', fmt: 'int' }, { key: 'share_of_paid', label: 'Share of paid slots', fmt: 'pct' },
      { key: 'ad_dependence', label: 'Ad dependence', fmt: 'pct' }],
      option: (rows) => C.paidByBrandOption(rows, { highlight: hl() }), height: (rows) => C.barHeight(rows.length),
    }).show(rpcF('m_paid_by_brand').then((rows) => rows.slice(0, 12)));

    card(g, { id: 'organic_vs_paid', title: 'Organic against paid share by brand', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'organic_slots', label: 'Organic slots', fmt: 'int' }, { key: 'paid_slots', label: 'Paid slots', fmt: 'int' },
      { key: 'organic_sos', label: 'Organic SoS', fmt: 'pct' }, { key: 'paid_sos', label: 'Paid SoS', fmt: 'pct' }],
      option: (rows) => C.scatterOption(rows, { highlight: hl() }), height: () => 420,
    }).show(getSos());

    card(g, { id: 'ad_intensity_by_region', title: 'Ad intensity by brand and region', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'region', label: 'Region' }, { key: 'slots', label: 'Slots', fmt: 'int' },
      { key: 'paid_slots', label: 'Paid slots', fmt: 'int' }, { key: 'ad_intensity', label: 'Ad intensity', fmt: 'pct' },
      { key: 'region_paid_slots', label: 'Paid slots in region', fmt: 'int' }, { key: 'share_of_paid', label: 'Share of paid slots there', fmt: 'pct' }],
      option: (rows) => C.adIntensityHeatmapOption(rows, { highlight: hl() }), height: () => 420,
    }).show(rpcF('m_brand_ad_intensity_by_region'));

    // Promotion mix: the region menu picks the rows (all regions together by default).
    const promo = card(g, { id: 'promotion_mix', title: 'Paid ad, offer, both or neither', half: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'paid_only', label: 'Paid only', fmt: 'int' },
      { key: 'offer_only', label: 'Offer only', fmt: 'int' }, { key: 'both_paid_and_offer', label: 'Both', fmt: 'int' }, { key: 'neither', label: 'Neither', fmt: 'int' }],
      option: (rows) => C.promotionMixOption(rows), height: (rows) => C.barHeight(rows.length),
    });
    const select = el('select', { ariaLabel: 'Region for the promotion mix' });
    promo.body.before(el('div', { className: 'form' }, el('label', {}, 'Region ', select)));
    const mix = rpcF('m_promotion_mix');
    promo.show(mix.then((all) => C.sumPromoByBrand(all, '').slice(0, 12)));   // loading state now; a failure shows in the card
    mix.then((all) => {
      const regions = [...new Set(all.map((r) => r.region))].sort();
      select.replaceChildren(el('option', { value: '', textContent: 'All regions' }), ...regions.map((r) => el('option', { value: r, textContent: r })));
      select.onchange = () => promo.show(Promise.resolve(C.sumPromoByBrand(all, select.value).slice(0, 12)));
    }).catch(() => {});
  };
  // ---- Price ----

  window.Dash.tabs.price = (panel) => {
    const g = grid(panel);

    card(g, { id: 'discount_by_brand', title: 'Discount spread by brand', columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'listings', label: 'Listings with a discount', fmt: 'int' },
      { key: 'median', label: 'Median', fmt: 'pct' }, { key: 'p25', label: '25th percentile', fmt: 'pct' }, { key: 'p75', label: '75th percentile', fmt: 'pct' },
      { key: 'min', label: 'Min', fmt: 'pct' }, { key: 'max', label: 'Max', fmt: 'pct' }],
      option: (rows) => C.discountBoxOption(rows, { highlight: hl() }), height: (rows) => C.barHeight(rows.length),
    }).show(rpcF('m_discount_by_brand').then((rows) => rows.slice(0, 12)));

    const index = rpcF('m_price_index');
    for (const unit of ['ml', 'g']) {
      card(g, { id: `price_index_${unit}`, defId: 'price_index', title: `Price index per 100 ${unit}`, half: true, empty: `No brand with a priced pack in ${unit} in this range`, columns: [
        { key: 'brand', label: 'Brand' }, { key: 'unit', label: 'Unit' }, { key: 'price_index', label: 'Price index', fmt: 'num' }, { key: 'median_unit_price', label: `Median ₹ per 100 ${unit}`, fmt: 'rupee' },
        { key: 'priced_slots', label: 'Priced slots', fmt: 'int' }, { key: 'left_out_slots', label: 'Left out', fmt: 'int' }],
        option: (rows) => C.priceIndexOption(rows, { unit, highlight: hl() }), height: (rows) => C.barHeight(rows.length),
      }).show(index.then((rows) => C.selectPriceIndex(rows, unit, hl())));
    }

    const place = window.Dash.state.region ? 'PIN' : 'Region';
    card(g, { id: 'pack_size', title: 'Most common pack size by keyword and ' + place.toLowerCase(), columns: [
      { key: 'keyword', label: 'Keyword' }, { key: 'place', label: place }, { key: 'pack_size', label: 'Most common pack' },
      { key: 'pack_slots', label: 'Slots', fmt: 'int' }, { key: 'cell_slots', label: 'Slots in cell', fmt: 'int' }, { key: 'share', label: 'Share', fmt: 'pct' }],
    }).show(rpcF('m_pack_size'));

    card(g, { id: 'brand_pack_size', title: 'Most common pack size by brand and keyword', columns: [
      { key: 'brand', label: 'Brand' }, { key: 'keyword', label: 'Keyword' }, { key: 'pack_size', label: 'Most common pack' },
      { key: 'pack_slots', label: 'Slots', fmt: 'int' }, { key: 'brand_slots', label: 'Brand slots there', fmt: 'int' }, { key: 'share', label: 'Share', fmt: 'pct' }],
    }).show(rpcF('m_brand_pack_size'));
  };

  // ---- Dark stores ----

  window.Dash.tabs.darkstores = (panel) => {
    const g = grid(panel);

    card(g, { id: 'dark_store_mix', title: 'Store type by brand', withTable: true, columns: [
      { key: 'brand', label: 'Brand' }, { key: 'slots', label: 'Slots', fmt: 'int' }, { key: 'express_slots', label: 'Express', fmt: 'int' },
      { key: 'longtail_slots', label: 'Longtail', fmt: 'int' }, { key: 'super_longtail_slots', label: 'Super longtail', fmt: 'int' },
      { key: 'other_slots', label: 'Other', fmt: 'int' }, { key: 'express_share', label: 'Express share', fmt: 'pct' },
      { key: 'brand_express_stores', label: 'Express stores', fmt: 'int' }, { key: 'store_reach', label: 'Store reach', fmt: 'pct' }],
      option: (rows) => C.storeMixOption(rows), height: (rows) => C.barHeight(rows.length),
    }).show(rpcF('m_dark_store_mix').then((rows) => rows.slice(0, 12)));

    card(g, { id: 'stores_by_pin', title: 'Stores seen at each PIN', columns: [
      { key: 'pin_code', label: 'PIN' }, { key: 'region', label: 'Region' }, { key: 'merchant_store_id', label: 'Store' },
      { key: 'merchant_type', label: 'Type' }, { key: 'searches', label: 'Searches', fmt: 'int' }, { key: 'slots', label: 'Slots', fmt: 'int' },
      { key: 'first_day', label: 'First seen' }, { key: 'last_day', label: 'Last seen' }],
    }).show(rpcF('m_stores_by_pin'));
  };

  // ---- Explore ----

  const EXPLORE_COLUMNS = [
    { key: 'day', label: 'Day' }, { key: 'keyword', label: 'Keyword' }, { key: 'pin_code', label: 'PIN' }, { key: 'region', label: 'Region' },
    { key: 'slot', label: 'Slot', fmt: 'int' }, { key: 'brand_display', label: 'Brand' }, { key: 'product', label: 'Product' },
    { key: 'size', label: 'Size' }, { key: 'selling_price_rs', label: 'Price', fmt: 'rupee' }, { key: 'mrp_rs', label: 'MRP', fmt: 'rupee' },
    { key: 'is_paid', label: 'Paid', fmt: 'bool' }, { key: 'has_offer', label: 'Offer', fmt: 'bool' }, { key: 'merchant_type', label: 'Store type' },
    { key: 'unit_price', label: '₹ per 100 ml/g', fmt: 'num' }, { key: 'discount_pct_calc', label: 'Discount', fmt: 'pct' }];
  const PAGE = 50, CSV_PAGE = 500, CSV_MAX = 50000;

  // m_explore pages itself (page, page_size up to 500), so it is called directly, not through Dash.rpc's range paging.
  const explorePage = async (page, size, filter = f()) => {
    const { data, error } = await window.Dash.client.rpc('m_explore', { f: filter, page, page_size: size });
    if (error) throw error;
    return data;
  };

  window.Dash.tabs.explore = (panel) => {
    let page = 1, cancelled = false, busy = false;
    const idle = 'Download CSV (up to 50,000 rows)';
    const status = el('span', {});
    let shown = false;
    const prev = el('button', { type: 'button', textContent: 'Previous', onclick: () => go(page - 1) });
    const next = el('button', { type: 'button', textContent: 'Next', onclick: () => go(page + 1) });
    const download = el('button', { type: 'button', textContent: idle, onclick: () => { if (busy) cancelled = true; else downloadAll(); } });
    const c = card(panel, { id: 'explore', title: 'Slots', columns: EXPLORE_COLUMNS, noCsv: true });   // the big download below replaces the one-page CSV
    c.body.before(el('div', { className: 'pager' }, prev, status, next, download));

    // Buttons stay off while a page loads. A failed page keeps the old one on screen and its number; an empty page after Next
    // means the last page was full, so step back and keep Next off.
    async function go(target) {
      prev.disabled = next.disabled = true;
      status.textContent = `Loading page ${target}…`;
      try {
        const data = await explorePage(target, PAGE);
        if (!data.length && shown) { status.textContent = `Page ${page}`; prev.disabled = page === 1; return; }
        page = target;
        shown = true;
        c.show(Promise.resolve(data));
        status.textContent = `Page ${page}`;
        prev.disabled = page === 1;
        next.disabled = data.length < PAGE;
      } catch (err) {
        if (window.Dash.classifyError(err) === 'auth') return window.Dash.sessionLost();
        if (!shown) c.show(Promise.reject(err));
        status.textContent = `Page ${page}. ${window.Dash.errorText(err)}`;
        prev.disabled = page === 1 || !shown;
        next.disabled = !shown;
      }
    }

    async function downloadAll() {
      const all = [];
      const fixed = f();   // one filter for every page, so the file is one consistent set
      busy = true; cancelled = false;
      try {
        // a filter or tab change rebuilds the panel, which detaches this button: cancel then
        for (let p = 1; all.length < CSV_MAX && !cancelled && download.isConnected; p += 1) {
          download.textContent = `Downloading ${fmtInt(all.length)} rows. Click to cancel`;
          const data = await explorePage(p, CSV_PAGE, fixed);
          all.push(...data);
          if (data.length < CSV_PAGE) break;
        }
        if (cancelled || !download.isConnected) { download.textContent = 'Cancelled'; return; }
        const rows = all.slice(0, CSV_MAX);
        if (!rows.length) { download.textContent = 'Nothing to download'; return; }
        const columns = Object.keys(rows[0]).map((key) => ({ key, label: key }));
        window.Dash.download(`explore_${window.Dash.fileTag(window.Dash.state)}.csv`, window.Dash.csvText(columns, rows));
        download.textContent = `Downloaded ${fmtInt(rows.length)} rows` + (rows.length >= CSV_MAX ? ' (limit reached — narrow the filters for the rest)' : '');
      } catch (err) {
        if (window.Dash.classifyError(err) === 'auth') return window.Dash.sessionLost();
        download.textContent = window.Dash.errorText(err);
      } finally {
        busy = false;
        setTimeout(() => { if (!busy) download.textContent = idle; }, 4000);
      }
    }

    go(1);
  };
})();
