'use strict';
'require view';
'require rpc';
'require ui';
'require dom';
'require network';

/* Like E(), but plain values always become text nodes. E() assigns a bare
   string to innerHTML, and SSIDs or operator names come from the air. */
function el(tag, attr, children) {
	if (children != null && typeof children !== 'object')
		children = [ children ];
	return E(tag, attr, children);
}

/* Backend rpcd luci.rfanalyzer (see /usr/libexec/rpcd/luci.rfanalyzer) */
var lteStatus  = rpc.declare({ object: 'luci.rfanalyzer', method: 'lte_status' });
var ltePhy     = rpc.declare({ object: 'luci.rfanalyzer', method: 'lte_phy' });
var lteFft     = rpc.declare({ object: 'luci.rfanalyzer', method: 'lte_fft',    params: ['scStart', 'scNum'] });
var lteCells   = rpc.declare({ object: 'luci.rfanalyzer', method: 'lte_cells',  params: ['bands'] });
var lteFreeze  = rpc.declare({ object: 'luci.rfanalyzer', method: 'lte_freeze', params: ['on'] });
var lteUnlock  = rpc.declare({ object: 'luci.rfanalyzer', method: 'lte_unlock' });
var wifiStat   = rpc.declare({ object: 'luci.rfanalyzer', method: 'wifi_status' });
var wifiScan   = rpc.declare({ object: 'luci.rfanalyzer', method: 'wifi_scan',   params: ['device'] });
var wifiRadio  = rpc.declare({ object: 'luci.rfanalyzer', method: 'wifi_radio',  params: ['device'] });
var wifiLive   = rpc.declare({ object: 'luci.rfanalyzer', method: 'wifi_live',   params: ['device'] });
var wifiSurvey = rpc.declare({ object: 'luci.rfanalyzer', method: 'wifi_survey', params: ['device'] });

var LO = -38, HI = -6;                    /* dBFs colour scale */
var SS = 2;                               /* canvas supersampling (crisp) */
var CW = 512, WAVE_H = 110, WF_H = 300;   /* LTE spectrum logical size */
var WG_W = 640, WG_H = 210;               /* WiFi graph logical size */
var LV_W = 640, LV_H = 150, N_MAX = 120;  /* live monitor logical size + history */
var CL_W = 640, CL_H = 170;               /* channel-load logical size */

var wfRows = [], wfRunning = false, wfTimer = null, lastBins = null, phyTimer = null, frozen = false;
var liveMons = [];
var idleTimer = null;

function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }
function begin(ctx, canvas, lw, lh) { ctx.setTransform(canvas.width / lw, 0, 0, canvas.height / lh, 0, 0); }

function colormap(t) {
	t = clamp01(t);
	var r, g, b;
	if (t < 0.25)      { r = 0;                               g = Math.round(t * 4 * 255);               b = 255; }
	else if (t < 0.5)  { r = 0;                               g = 255;                                   b = Math.round((1 - (t - 0.25) * 4) * 255); }
	else if (t < 0.75) { r = Math.round((t - 0.5) * 4 * 255); g = 255;                                   b = 0; }
	else               { r = 255;                             g = Math.round((1 - (t - 0.75) * 4) * 255); b = 0; }
	return 'rgb(' + r + ',' + g + ',' + b + ')';
}

function drawWaterfall(canvas, rowH) {
	var ctx = canvas.getContext('2d'); begin(ctx, canvas, CW, WF_H); var W = CW, H = WF_H;
	ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, W, H);
	for (var y = 0; y < wfRows.length && y * rowH < H; y++) {
		var row = wfRows[y], n = row.length;
		if (!n) continue;
		for (var x = 0; x < n; x++) {
			ctx.fillStyle = colormap((row[x] - LO) / (HI - LO));
			ctx.fillRect(Math.floor(x * W / n), y * rowH, Math.ceil(W / n), rowH);
		}
	}
}

function drawWaveform(canvas, bins) {
	var ctx = canvas.getContext('2d'); begin(ctx, canvas, CW, WAVE_H); var W = CW, H = WAVE_H, n = bins ? bins.length : 0;
	ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, W, H);
	ctx.strokeStyle = '#222'; ctx.lineWidth = 1;
	for (var g = 1; g < 4; g++) { var gy = H * g / 4; ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(W, gy); ctx.stroke(); }
	if (n < 2) return;
	function yOf(db) { return H - clamp01((db - LO) / (HI - LO)) * H; }
	ctx.beginPath(); ctx.moveTo(0, H);
	for (var x = 0; x < n; x++) ctx.lineTo(x * W / (n - 1), yOf(bins[x]));
	ctx.lineTo(W, H); ctx.closePath();
	ctx.fillStyle = 'rgba(0,200,120,0.22)'; ctx.fill();
	ctx.beginPath();
	for (var x2 = 0; x2 < n; x2++) { var px = x2 * W / (n - 1), py = yOf(bins[x2]); x2 ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
	ctx.strokeStyle = '#2ecc71'; ctx.lineWidth = 1.5; ctx.stroke();
}

/* WiFi: one rounded hump per network on its channel, peak = signal (band wide).
   ourCh (optional) marks the channel this router operates on. */
function drawWifiGraph(canvas, nets, ourCh) {
	var ctx = canvas.getContext('2d'); begin(ctx, canvas, WG_W, WG_H); var W = WG_W, H = WG_H;
	ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, W, H);
	ctx.textAlign = 'left';
	if (!nets || !nets.length) { ctx.fillStyle = '#888'; ctx.font = '12px sans-serif'; ctx.fillText('Run a scan to see channels.', 10, 22); return; }
	var chs = nets.map(function (n) { return parseInt(n.channel, 10) || 0; }).filter(Boolean);
	var minC = Math.min.apply(null, chs), maxC = Math.max.apply(null, chs);
	if (maxC <= 14) { minC = 1; maxC = 13; } else { minC -= 2; maxC += 2; }
	if (ourCh) { if (ourCh < minC) minC = ourCh; if (ourCh > maxC) maxC = ourCh; }
	var span = (maxC - minC) || 1, padL = 30, top = 8, plotW = W - padL - 10, plotH = H - 22 - top, baseY = top + plotH;
	function xOf(ch) { return padL + (ch - minC) / span * plotW; }
	function yOf(dbm) { return top + (1 - clamp01((dbm + 95) / 70)) * plotH; }
	ctx.font = '11px sans-serif'; ctx.textAlign = 'center';
	for (var c = minC; c <= maxC; c++) {
		var gx = xOf(c); ctx.strokeStyle = '#1e1e1e'; ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, baseY); ctx.stroke();
		ctx.fillStyle = '#888'; ctx.fillText('' + c, gx, H - 5);
	}
	ctx.textAlign = 'right';
	[-90, -70, -50, -30].forEach(function (d) { var gy = yOf(d); ctx.strokeStyle = '#161616'; ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - 10, gy); ctx.stroke(); ctx.fillStyle = '#888'; ctx.fillText(d, padL - 4, gy + 3); });
	/* our own operating channel: dashed marker + label behind the humps */
	if (ourCh && ourCh >= minC && ourCh <= maxC) {
		var ox = xOf(ourCh);
		ctx.setLineDash([4, 3]); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1;
		ctx.beginPath(); ctx.moveTo(ox, top); ctx.lineTo(ox, baseY); ctx.stroke(); ctx.setLineDash([]);
		ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(ox - 4, top); ctx.lineTo(ox + 4, top); ctx.lineTo(ox, top + 6); ctx.closePath(); ctx.fill();
		ctx.textAlign = 'center'; ctx.font = 'bold 10px sans-serif'; ctx.fillText('this router', ox, top + 16);
	}
	var pal = ['#2ecc71', '#3498db', '#e67e22', '#9b59b6', '#e74c3c', '#1abc9c', '#f1c40f', '#e84393'], seen = {};
	nets.forEach(function (n, i) {
		var ch = parseInt(n.channel, 10) || 0, sig = parseFloat(n.signal);
		if (!ch || isNaN(sig)) return;
		var col = pal[i % pal.length], cx = xOf(ch), peakY = yOf(sig), hw = (2 / span) * plotW;
		ctx.beginPath(); ctx.moveTo(cx - hw, baseY);
		ctx.quadraticCurveTo(cx - hw * 0.5, peakY, cx, peakY);
		ctx.quadraticCurveTo(cx + hw * 0.5, peakY, cx + hw, baseY);
		ctx.closePath();
		ctx.globalAlpha = 0.15; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1;
		ctx.strokeStyle = col; ctx.lineWidth = 1.5; ctx.stroke();
		var k = seen[ch] = (seen[ch] || 0) + 1;      /* stagger labels sharing a channel */
		ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.fillText((n.ssid || '(hidden)').substr(0, 12), cx, peakY - 4 - (k - 1) * 12);
	});
}

/* live monitor of an operating channel: utilisation% + false CCA/s over time.
   util and fcca are the per-monitor history arrays. */
function drawLive(canvas, util, fcca) {
	var ctx = canvas.getContext('2d'); begin(ctx, canvas, LV_W, LV_H); var W = LV_W, H = LV_H;
	ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, W, H);
	var padL = 28, top = 6, strip = 14, plotH = H - top - strip - 14, baseY = top + plotH, plotW = W - padL - 8;
	ctx.font = '10px sans-serif'; ctx.textAlign = 'right';
	[0, 25, 50, 75, 100].forEach(function (u) { var gy = baseY - u / 100 * plotH; ctx.strokeStyle = '#161616'; ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - 8, gy); ctx.stroke(); ctx.fillStyle = '#888'; ctx.fillText(u, padL - 3, gy + 3); });
	var n = util.length;
	if (n > 1) {
		var fmax = Math.max.apply(null, fcca); if (fmax < 1) fmax = 1;
		ctx.beginPath();
		for (var j = 0; j < n; j++) { var xj = padL + j * plotW / (N_MAX - 1), yj = baseY - clamp01(fcca[j] / fmax) * plotH; j ? ctx.lineTo(xj, yj) : ctx.moveTo(xj, yj); }
		ctx.strokeStyle = '#e67e22'; ctx.lineWidth = 1; ctx.stroke();
		ctx.beginPath();
		for (var i = 0; i < n; i++) { var xi = padL + i * plotW / (N_MAX - 1), yi = baseY - clamp01(util[i] / 100) * plotH; i ? ctx.lineTo(xi, yi) : ctx.moveTo(xi, yi); }
		ctx.strokeStyle = '#2ecc71'; ctx.lineWidth = 1.5; ctx.stroke();
		for (var k = 0; k < n; k++) { var xk = padL + k * plotW / (N_MAX - 1); ctx.fillStyle = colormap(clamp01(util[k] / 50)); ctx.fillRect(xk, H - strip - 8, Math.ceil(plotW / (N_MAX - 1)) + 1, strip); }
	}
	ctx.textAlign = 'left'; ctx.fillStyle = '#2ecc71'; ctx.fillText('util %', padL + 2, top + 9);
	ctx.fillStyle = '#e67e22'; ctx.fillText('false CCA/s (scaled)', padL + 44, top + 9);
}

function freqToCh(f) { return (f > 2400 && f < 2500) ? Math.round((f - 2407) / 5) : (f >= 5000 ? Math.round((f - 5000) / 5) : f); }

/* channel load: per-channel busy/active utilisation from survey dump. Only the
   operating channel (in use) carries live data; others show what the radio
   measured while it last visited them (grey). */
function drawChannelLoad(canvas, chans) {
	var ctx = canvas.getContext('2d'); begin(ctx, canvas, CL_W, CL_H); var W = CL_W, H = CL_H;
	ctx.fillStyle = '#0a0a0a'; ctx.fillRect(0, 0, W, H);
	ctx.textAlign = 'left';
	var list = (chans || []).filter(function (c) { return (+c.active) > 0; }).map(function (c) {
		var u = (+c.active > 0) ? 100 * (+c.busy) / (+c.active) : 0; if (u < 0) u = 0; if (u > 100) u = 100;
		return { ch: freqToCh(+c.freq), util: u, inuse: (c.inuse === true || c.inuse === 'true') };
	});
	if (!list.length) { ctx.fillStyle = '#888'; ctx.font = '12px sans-serif'; ctx.fillText('Run a scan to measure channel load.', 10, 22); return; }
	list.sort(function (a, b) { return a.ch - b.ch; });
	var padL = 28, top = 8, botAx = 16, plotH = H - top - botAx, baseY = top + plotH, plotW = W - padL - 10;
	ctx.font = '10px sans-serif'; ctx.textAlign = 'right';
	[0, 25, 50, 75, 100].forEach(function (u) { var gy = baseY - u / 100 * plotH; ctx.strokeStyle = '#161616'; ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(W - 10, gy); ctx.stroke(); ctx.fillStyle = '#888'; ctx.fillText(u, padL - 4, gy + 3); });
	var n = list.length, gap = plotW / n, bw = Math.min(gap * 0.6, 40);
	ctx.textAlign = 'center'; ctx.font = '11px sans-serif';
	list.forEach(function (c, i) {
		var cx = padL + gap * (i + 0.5), bh = c.util / 100 * plotH, x = cx - bw / 2, y = baseY - bh;
		ctx.fillStyle = c.inuse ? colormap(clamp01(c.util / 50)) : '#555';
		ctx.fillRect(x, y, bw, bh);
		ctx.fillStyle = c.inuse ? '#fff' : '#999'; ctx.fillText(c.ch, cx, H - 4);
		if (c.util >= 1) { ctx.fillStyle = '#ccc'; ctx.font = '10px sans-serif'; ctx.fillText(c.util.toFixed(0) + '%', cx, y - 2); ctx.font = '11px sans-serif'; }
	});
}

function fmt(v, unit) { return (v === undefined || v === null || v === '') ? '-' : (unit ? (v + ' ' + unit) : ('' + v)); }
function valid(v, bad) { return (v === undefined || v === null || v === '' || v === bad) ? null : v; }

function qualCell(val) {
	var n = parseFloat(val);
	var txt = isNaN(n) ? '-' : (val + ' dB (' + (n >= 15 ? 'good' : n >= 5 ? 'fair' : 'poor') + ')');
	var td = el('td', { 'class': 'td' }, txt);
	if (!isNaN(n)) { td.style.color = n >= 15 ? '#43a047' : n >= 5 ? '#fb8c00' : '#e53935'; td.style.fontWeight = 'bold'; }
	return td;
}

return view.extend({
	load: function () { return Promise.all([ wifiStat().catch(function () { return {}; }) ]); },

	render: function (data) {
		var wifi = (data && data[0]) || {};
		var S = 'margin:.6em 0';

		/* idle safety: if the spectrum or a live poll is left running and nobody
		   interacts for 3 min, stop the polls (not the page) so the LTE module
		   is not hammered forever. Toggle with autoStopBtn. */
		var autoStop = true;
		function anyRunning() { return wfRunning || liveMons.some(function (m) { return m.isRunning(); }) || !!phyTimer; }
		function stopPolls() {
			if (wfRunning) { wfRunning = false; if (wfTimer) { clearTimeout(wfTimer); wfTimer = null; } wfBtn.textContent = 'Start spectrum'; wfBtn.className = 'btn cbi-button cbi-button-action'; }
			liveMons.forEach(function (m) { if (m.isRunning()) m.stop(); });
			if (phyTimer) { clearInterval(phyTimer); phyTimer = null; phyAuto.textContent = 'Auto-refresh: off'; }
			if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
		}
		function resetIdle() {
			if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
			if (!autoStop || !anyRunning()) return;
			idleTimer = setTimeout(stopPolls, 180000);
		}
		var autoStopBtn = el('button', { 'class': 'btn cbi-button' }, 'Idle auto-stop 3 min: on');
		autoStopBtn.addEventListener('click', function () {
			autoStop = !autoStop;
			autoStopBtn.textContent = 'Idle auto-stop 3 min: ' + (autoStop ? 'on' : 'off');
			if (autoStop) resetIdle(); else if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
		});

		/* ---- LTE status + serving cell ---- */
		var statusNode = el('div', { 'role': 'status' }, '-');
		var freezeBtn  = el('button', { 'class': 'btn cbi-button cbi-button-negative' }, 'Freeze: off');
		function renderStatus(s) {
			s = s || {};
			var reg = (s.reg == 1 || s.reg == 5) ? 'registered' : 'limited service';
			var ar = valid(s.arfcn, '4294967295'), pc = valid(s.pci, '0');
			dom.content(statusNode, [
				el('b', {}, 'LTE: '), reg,
				el('span', { 'style': 'margin-left:1.5em' }, 'RSRP '), el('b', {}, fmt(s.rsrp, 'dBm')),
				el('span', { 'style': 'margin-left:1.5em' }, 'Serving cell '),
				el('b', {}, ar ? ('EARFCN ' + ar + ', PCI ' + fmt(pc)) : 'none'),
				s.operator ? el('span', { 'style': 'margin-left:1.5em' }, 'Operator ' + s.operator) : ''
			]);
		}
		function refreshStatus() { return lteStatus().then(renderStatus, function () { renderStatus({}); }); }
		freezeBtn.addEventListener('click', function () {
			var want = frozen ? 0 : 1; freezeBtn.disabled = true;
			lteFreeze(want).then(function () {
				frozen = !!want;
				freezeBtn.textContent = 'Freeze: ' + (frozen ? 'on' : 'off');
				freezeBtn.className = 'btn cbi-button ' + (frozen ? 'cbi-button-positive' : 'cbi-button-negative');
				refreshStatus();
			}).finally(function () { freezeBtn.disabled = false; });
		});

		/* ---- PHY table (always shown, '-' when absent) ---- */
		var phyBody = el('div', {});
		function trow(label, c0, c1) { return el('tr', { 'class': 'tr' }, [ el('td', { 'class': 'td' }, label), c0, c1 ]); }
		function td(v) { return el('td', { 'class': 'td' }, fmt(v)); }
		function renderPhy(p) {
			p = p || {};
			var tbl = el('table', { 'class': 'table' }, [
				el('tr', { 'class': 'tr table-titles' }, [ el('th', { 'class': 'th' }, 'Metric'), el('th', { 'class': 'th' }, 'Antenna 0'), el('th', { 'class': 'th' }, 'Antenna 1') ]),
				trow('RSRP (dBm)',  td(p.rsrp0),  td(p.rsrp1)),
				trow('Noise (dBm)', td(p.noise0), td(p.noise1)),
				trow('CINR (dB)',   qualCell(p.cinr0), qualCell(p.cinr1)),
				trow('WB SINR (dB)', qualCell(p.sinr0), qualCell(p.sinr1)),
				trow('AGC gain (dB)', td(p.agc0), td(p.agc1)),
				trow('RX PSD (dBm)', td(p.psd0), td(p.psd1))
			]);
			var extra = el('div', { 'style': 'margin-top:.4em;opacity:.7' }, [
				'Sync ', el('b', {}, fmt(p.sync)),
				el('span', { 'style': 'margin-left:1.5em' }, 'RSRQ '), el('b', {}, fmt(p.rsrq, 'dB')),
				el('span', { 'style': 'margin-left:1.5em' }, 'Freq offset '), el('b', {}, fmt(p.foff, 'Hz'))
			]);
			dom.content(phyBody, [ tbl, extra ]);
		}
		renderPhy({});
		function refreshPhy() { return ltePhy().then(renderPhy, function () { renderPhy({}); }); }
		var phyBtn  = el('button', { 'class': 'btn cbi-button cbi-button-action' }, 'Refresh');
		phyBtn.addEventListener('click', function () { refreshStatus(); refreshPhy(); });
		var phyAuto = el('button', { 'class': 'btn cbi-button' }, 'Auto-refresh: off');
		phyAuto.addEventListener('click', function () {
			if (phyTimer) { clearInterval(phyTimer); phyTimer = null; phyAuto.textContent = 'Auto-refresh: off'; }
			else { phyTimer = setInterval(function () { refreshStatus(); refreshPhy(); }, 2000); phyAuto.textContent = 'Auto-refresh: on'; refreshStatus(); refreshPhy(); resetIdle(); }
		});

		/* ---- LTE spectrum ---- */
		var waveCanvas = el('canvas', { 'width': CW * SS, 'height': WAVE_H * SS, 'style': 'width:100%;height:' + WAVE_H + 'px;border:1px solid #333;background:#0a0a0a;display:block' });
		var wfCanvas   = el('canvas', { 'width': CW * SS, 'height': WF_H * SS, 'style': 'width:100%;height:' + WF_H + 'px;image-rendering:pixelated;border:1px solid #333;border-top:none;background:#0a0a0a;display:block' });
		var wfInfo = el('span', { 'style': 'margin-left:1em;opacity:.7' }, '');
		var wfBtn  = el('button', { 'class': 'btn cbi-button cbi-button-action' }, 'Start spectrum');
		var spd = el('input', { 'type': 'range', 'min': '300', 'max': '3000', 'step': '100', 'value': '500', 'aria-label': 'Update interval', 'style': 'vertical-align:middle;width:140px' });
		var spdLbl = el('span', { 'style': 'opacity:.7' }, '0.5 s');
		spd.addEventListener('input', function () { spdLbl.textContent = (spd.value / 1000).toFixed(1) + ' s'; });
		function wfDelay() { return parseInt(spd.value, 10) || 500; }
		var strh = el('input', { 'type': 'range', 'min': '1', 'max': '10', 'step': '1', 'value': '4', 'aria-label': 'Waterfall row height', 'style': 'vertical-align:middle;width:120px' });
		var strhLbl = el('span', { 'style': 'opacity:.7' }, '4 px');
		function rowH() { return parseInt(strh.value, 10) || 4; }
		strh.addEventListener('input', function () { strhLbl.textContent = rowH() + ' px'; if (wfRows.length) drawWaterfall(wfCanvas, rowH()); });
		function wfLoop() {
			if (!wfRunning) return;
			lteFft(1, 96).then(function (r) {
				if (r && r.bins && r.bins.length >= 2) {
					lastBins = r.bins;
					drawWaveform(waveCanvas, r.bins);
					wfRows.unshift(r.bins); if (wfRows.length > 400) wfRows.pop();
					drawWaterfall(wfCanvas, rowH());
					wfInfo.textContent = r.min + ' / ' + r.max + ' dBFs, ' + r.bins.length + ' bins, ' + wfRows.length + ' rows';
				} else if (lastBins) { drawWaveform(waveCanvas, lastBins); }
			}).catch(function () {}).then(function () { if (wfRunning) wfTimer = setTimeout(wfLoop, wfDelay()); });
		}
		wfBtn.addEventListener('click', function () {
			if (wfRunning) { wfRunning = false; if (wfTimer) { clearTimeout(wfTimer); wfTimer = null; } wfBtn.textContent = 'Start spectrum'; wfBtn.className = 'btn cbi-button cbi-button-action'; }
			else { wfRunning = true; wfBtn.textContent = 'Stop spectrum'; wfBtn.className = 'btn cbi-button cbi-button-negative'; wfLoop(); resetIdle(); }
		});
		drawWaveform(waveCanvas, null); drawWaterfall(wfCanvas, rowH());
		var legend = el('div', { 'style': 'margin-top:.4em;opacity:.7' }, 'Blue to red = weak to strong (dBFs). Serving cell carrier only (about 20 MHz). Next frame is fetched after the previous returns.');

		/* ---- LTE cells ---- */
		var cellsBody = el('div', { 'style': 'min-height:1.4em' });
		var cellsBtn  = el('button', { 'class': 'btn cbi-button cbi-button-negative' }, 'Scan cells');
		var unlockBtn = el('button', { 'class': 'btn cbi-button' }, 'Resume auto');
		unlockBtn.addEventListener('click', function () {
			unlockBtn.disabled = true;
			lteUnlock().then(function () { frozen = false; freezeBtn.textContent = 'Freeze: off'; freezeBtn.className = 'btn cbi-button cbi-button-negative'; refreshStatus(); }).finally(function () { unlockBtn.disabled = false; });
		});
		cellsBtn.addEventListener('click', function () {
			cellsBtn.disabled = true;
			dom.content(cellsBody, el('em', {}, 'scanning (about 16 s)...'));
			lteCells('42,43').then(function (r) {
				var cells = (r && r.cells) || [];
				if (!cells.length) { dom.content(cellsBody, el('em', {}, 'No cells found.')); return; }
				var rows = [ el('tr', { 'class': 'tr table-titles' }, [ el('th', { 'class': 'th' }, 'EARFCN'), el('th', { 'class': 'th' }, 'PCI'), el('th', { 'class': 'th' }, 'RSRP (dBm)'), el('th', { 'class': 'th' }, 'RSRQ (dB)'), el('th', { 'class': 'th' }, 'Type') ]) ];
				cells.forEach(function (c) { rows.push(el('tr', { 'class': 'tr' }, [ el('td', { 'class': 'td' }, c.arfcn), el('td', { 'class': 'td' }, c.pci), el('td', { 'class': 'td' }, c.rsrp), el('td', { 'class': 'td' }, c.rsrq), el('td', { 'class': 'td' }, c.type) ])); });
				dom.content(cellsBody, el('table', { 'class': 'table' }, rows));
			}).finally(function () { cellsBtn.disabled = false; });
		});

		/* ---- WiFi ---- */
		var wifiBody = el('div', {});
		function buildWifi(ifaces) {
			ifaces = ifaces || [];
			if (!ifaces.length) { dom.content(wifiBody, el('em', {}, 'No WiFi interface available.')); return; }
			var sel  = el('select', { 'class': 'cbi-input-select', 'aria-label': 'WiFi interface' }, ifaces.map(function (i) { return el('option', { 'value': i }, i); }));
			var wbtn = el('button', { 'class': 'btn cbi-button cbi-button-negative' }, 'Scan & analyze');
			var wGraph = el('canvas', { 'width': WG_W * SS, 'height': WG_H * SS, 'style': 'width:100%;height:' + WG_H + 'px;border:1px solid #333;background:#0a0a0a;display:block;margin-top:.4em' });
			var clCanvas = el('canvas', { 'width': CL_W * SS, 'height': CL_H * SS, 'style': 'width:100%;height:' + CL_H + 'px;border:1px solid #333;background:#0a0a0a;display:block;margin-top:.4em' });
			var wSurvey = el('div', { 'style': 'margin-top:.4em;opacity:.7' }, '');
			var radioLine = el('div', { 'style': 'margin-top:.2em;opacity:.7' }, '');
			var wout = el('div', { 'style': 'margin-top:.6em;min-height:1.4em' });
			drawWifiGraph(wGraph, []); drawChannelLoad(clCanvas, []);
			wbtn.addEventListener('click', function () {
				wbtn.disabled = true; dom.content(wout, el('em', {}, 'scanning...')); wSurvey.textContent = '';
				Promise.all([ wifiScan(sel.value), wifiRadio(sel.value).catch(function () { return {}; }), wifiSurvey(sel.value).catch(function () { return {}; }) ]).then(function (res) {
					var nets = (res[0] && res[0].results) || [], rd = res[1] || {}, sv = res[2] || {};
					nets.sort(function (a, b) { return parseFloat(b.signal) - parseFloat(a.signal); });
					var ourCh = null;
					(sv.chans || []).forEach(function (c) { if (c.inuse === true || c.inuse === 'true') ourCh = freqToCh(+c.freq); });
					drawWifiGraph(wGraph, nets, ourCh);
					drawChannelLoad(clCanvas, sv.chans || []);
					var rp = [];
					if (valid(rd.avg_rssi, '')) rp.push('avg RSSI ' + rd.avg_rssi + ' dBm');
					if (valid(rd.false_cca, '')) rp.push('false CCA ' + rd.false_cca);
					if (valid(rd.txpower, '')) rp.push('TX power ' + rd.txpower + ' dBm');
					if (valid(rd.sens_limit, '')) rp.push('sensitivity ' + rd.sens_limit);
					radioLine.textContent = rp.length ? ('Radio ' + rd.phy + ': ' + rp.join(', ')) : '';
					wSurvey.textContent = nets.length + ' networks found.' + (ourCh ? (' This router is on channel ' + ourCh + '.') : '');
					if (!nets.length) { dom.content(wout, el('em', {}, 'No networks.')); return; }
					var rows = [ el('tr', { 'class': 'tr table-titles' }, [ el('th', { 'class': 'th' }, 'SSID'), el('th', { 'class': 'th' }, 'Signal (dBm)'), el('th', { 'class': 'th' }, 'Channel'), el('th', { 'class': 'th' }, 'Encryption') ]) ];
					nets.forEach(function (n) { rows.push(el('tr', { 'class': 'tr' }, [ el('td', { 'class': 'td' }, n.ssid || '(hidden)'), el('td', { 'class': 'td' }, n.signal), el('td', { 'class': 'td' }, n.channel), el('td', { 'class': 'td' }, network.formatWifiEncryption(n.encryption) || '-') ])); });
					dom.content(wout, el('table', { 'class': 'table' }, rows));
				}).finally(function () { wbtn.disabled = false; });
			});

			/* operating-channel monitors: one live graph per radio (stacked) */
			function makeLive(device) {
				var util = [], fcca = [], prev = null, timer = null, running = false;
				var canvas = el('canvas', { 'width': LV_W * SS, 'height': LV_H * SS, 'style': 'width:100%;height:' + LV_H + 'px;border:1px solid #333;background:#0a0a0a;display:block;margin-top:.2em' });
				var header = el('div', { 'style': 'margin-top:.6em;font-weight:bold' }, device);
				var info = el('div', { 'style': 'margin-top:.3em;opacity:.7' }, 'Press Start to monitor the operating channel.');
				var btn = el('button', { 'class': 'btn cbi-button cbi-button-action' }, 'Start live');
				drawLive(canvas, util, fcca);
				function label(r) {
					var band = (r.freq > 2400 && r.freq < 2500) ? '2.4 GHz' : (r.freq >= 5000 ? '5 GHz' : '');
					header.textContent = (band ? band + ' - ' : '') + device + ' - ch ' + freqToCh(r.freq);
				}
				wifiLive(device).then(function (r) { if (r && r.freq) label(r); }).catch(function () {});
				function loop() {
					if (!running) return;
					wifiLive(device).then(function (r) {
						if (r && prev) {
							var dA = (r.active - prev.active), dB = (r.busy - prev.busy);
							var u = dA > 0 ? 100 * dB / dA : 0; if (u < 0) u = 0; if (u > 100) u = 100;
							var dF = (parseFloat(r.false_cca) || 0) - (parseFloat(prev.false_cca) || 0);
							var fps = (dA > 0 && dF > 0) ? dF / (dA / 1000) : 0;
							util.push(u); if (util.length > N_MAX) util.shift();
							fcca.push(fps); if (fcca.length > N_MAX) fcca.shift();
							drawLive(canvas, util, fcca);
							label(r);
							info.textContent = 'util ' + u.toFixed(1) + '%, false CCA ' + fps.toFixed(0) + '/s' + (valid(r.avg_rssi, '') ? (', avg RSSI ' + r.avg_rssi + ' dBm') : '');
						}
						if (r) prev = r;
					}).catch(function () {}).then(function () { if (running) timer = setTimeout(loop, 800); });
				}
				var mon = {
					isRunning: function () { return running; },
					stop: function () { running = false; if (timer) { clearTimeout(timer); timer = null; } btn.textContent = 'Start live'; btn.className = 'btn cbi-button cbi-button-action'; }
				};
				btn.addEventListener('click', function () {
					if (running) { mon.stop(); }
					else { running = true; prev = null; util.length = 0; fcca.length = 0; btn.textContent = 'Stop live'; btn.className = 'btn cbi-button cbi-button-negative'; loop(); resetIdle(); }
				});
				liveMons.push(mon);
				return el('div', {}, [ header, el('div', { 'style': S }, [ btn ]), canvas, info ]);
			}
			var opNodes = ifaces.map(function (i) { return makeLive(i); });

			dom.content(wifiBody, [
				el('div', { 'style': S }, [ sel, ' ', wbtn ]),
				el('div', { 'style': 'opacity:.7;margin-top:.4em' }, 'Signal by channel (whole band, from scan)'), wGraph,
				el('div', { 'style': 'opacity:.7;margin-top:.6em' }, 'Channel load (busy time per channel)'), clCanvas,
				el('div', { 'style': 'opacity:.7;margin-top:.2em' }, 'Coloured bar = current channel (live). Grey = measured only while the radio last passed through it.'),
				wSurvey, radioLine, wout,
				el('h4', { 'style': 'margin:1em 0 .2em' }, 'Operating channels'),
				el('div', { 'style': 'opacity:.7;margin-bottom:.2em' }, 'Live utilisation and interference of the channel each radio sits on.')
			].concat(opNodes));
		}
		buildWifi((wifi && wifi.ifaces) || []);

		/* ---- page (passive by default; only the scan buttons touch the links) ---- */
		var tools = el('div', {}, [
			el('div', { 'style': 'margin-bottom:1em' }, [
				autoStopBtn,
				el('span', { 'style': 'opacity:.7;margin-left:1em' }, 'Passive views do not disrupt anything. Only the two scan buttons below (WiFi "Scan & analyze" and LTE "Scan cells") briefly interrupt the links: a WiFi scan hops channels for a second or two, a cell scan interrupts LTE.')
			]),
			el('div', { 'class': 'cbi-section' }, [
				el('h3', {}, 'LTE 3.5 GHz (Sequans SQN3220)'),
				statusNode,
				el('div', { 'style': S }, [ phyBtn, ' ', phyAuto, ' ', freezeBtn ]),
				phyBody
			]),
			el('div', { 'class': 'cbi-section' }, [
				el('h3', {}, 'LTE spectrum'),
				el('div', { 'style': S }, [ wfBtn, wfInfo ]),
				el('div', { 'style': 'margin:.4em 0;opacity:.7' }, [
					'Speed ', spd, ' ', spdLbl,
					el('span', { 'style': 'margin-left:1.5em' }, 'Stretch '), strh, ' ', strhLbl
				]),
				waveCanvas, wfCanvas, legend
			]),
			el('div', { 'class': 'cbi-section' }, [
				el('h3', {}, 'LTE cells'),
				el('div', { 'style': 'opacity:.7;margin-bottom:.4em' }, 'Freeze holds the current serving cell. Forcing a specific cell is not exposed by the firmware.'),
				el('div', { 'style': S }, [ cellsBtn, ' ', unlockBtn ]),
				cellsBody
			]),
			el('div', { 'class': 'cbi-section' }, [ el('h3', {}, 'WiFi analyzer'), wifiBody ])
		]);

		var root = el('div', { 'class': 'cbi-map' }, [ el('h2', {}, 'RF Analysis'), tools ]);
		[ 'click', 'keydown', 'input', 'change' ].forEach(function (ev) { root.addEventListener(ev, resetIdle); });
		refreshStatus(); refreshPhy();
		return root;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
