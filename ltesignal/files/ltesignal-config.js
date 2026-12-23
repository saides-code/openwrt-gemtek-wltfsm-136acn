'use strict';
'require view';
'require form';
'require fs';
'require ui';

// Configuration page for the LTE signal -> LED meter.
// Everything overridable here or via UCI.
return view.extend({
	load: function() {
		// list of present LEDs, for the assignment drop-downs.
		// Entries under /sys/class/leds are symlinks: no type filter.
		return L.resolveDefault(fs.list('/sys/class/leds'), []).then(function(entries) {
			return (entries || [])
				.map(function(e) { return e.name; })
				.filter(function(n) { return n && n != '.' && n != '..'; })
				.sort();
		});
	},

	render: function(leds) {
		var m, s, o;
		leds = leds || [];

		m = new form.Map('ltesignal',
			_('LTE signal LEDs'),
			_('Drive the front-panel LEDs (antenna + bars 1-4) from the LTE module registration and RSRP level. LEDs not assigned here stay free for the standard OpenWrt triggers.'));

		s = m.section(form.TypedSection, 'ltesignal', _('General'));
		s.anonymous = true;
		s.addremove = false;

		o = s.tab('base', _('Base'));
		o = s.tab('rsrp', _('RSRP thresholds'));
		o = s.tab('leds', _('LED assignment'));

		// --- Base ---
		o = s.taboption('base', form.Flag, 'enabled', _('Enable'),
			_('When off, the LEDs are left to the standard triggers.'));
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('base', form.Value, 'poll_interval', _('Poll interval'),
			_('Seconds between one AT reading and the next.'));
		o.datatype = 'uinteger';
		o.default = '5';

		// --- RSRP thresholds (dBm) ---
		function rsrp(tab, name, title, def, desc) {
			var x = s.taboption(tab, form.Value, name, title, desc);
			x.datatype = 'integer';
			x.default = def;
			return x;
		}
		rsrp('rsrp', 'rsrp_good', _('"Good" threshold (dBm)'), '-100',
			_('Above this value the antenna LED is blue, below it is red.'));
		rsrp('rsrp', 'rsrp_bar1', _('Bar 1 on above (dBm)'), '-115');
		rsrp('rsrp', 'rsrp_bar2', _('Bar 2 on above (dBm)'), '-105');
		rsrp('rsrp', 'rsrp_bar3', _('Bar 3 on above (dBm)'), '-95');
		rsrp('rsrp', 'rsrp_bar4', _('Bar 4 on above (dBm)'), '-85');

		// --- LED assignment (combobox: detected LEDs, editable) ---
		function ledopt(name, title, def, desc) {
			var x = s.taboption('leds', form.Value, name, title, desc);
			leds.forEach(function(n) { x.value(n, n); });
			x.default = def;
			return x;
		}
		ledopt('antenna_blue', _('Antenna, blue (good signal)'), 'blue:mobile');
		ledopt('antenna_red', _('Antenna, red (weak / searching)'), 'red:mobile');
		ledopt('bar1', _('Bar 1, blue'), 'blue:signal-1');
		ledopt('bar1_weak', _('Bar 1, red (minimum signal)'), 'red:signal-1');
		ledopt('bar2', _('Bar 2, blue'), 'blue:signal-2');
		ledopt('bar3', _('Bar 3, blue'), 'blue:signal-3');
		ledopt('bar4', _('Bar 4, blue'), 'blue:signal-4');

		return m.render();
	}
});
