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
        el('button', { type: 'button', className: 'icon', textContent: 'ⓘ', title: 'What is this?', ariaLabel: 'Definition',
          onclick: () => { info.hidden = !info.hidden; } }));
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
    rpcF('m_promotion_mix').then((all) => {
      const regions = [...new Set(all.map((r) => r.region))].sort();
      select.replaceChildren(el('option', { value: '', textContent: 'All regions' }), ...regions.map((r) => el('option', { value: r, textContent: r })));
      select.onchange = () => promo.show(Promise.resolve(C.sumPromoByBrand(all, select.value).slice(0, 12)));
      select.onchange();
    }).catch((err) => promo.show(Promise.reject(err)));
  };
})();
