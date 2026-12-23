'use strict';
'require form';
'require network';

return network.registerProtocol('sequans', {
	getI18n: function() {
		return _('LTE (Sequans)');
	},

	getIfname: function() {
		return this._ubus('l3_device') || 'lte';
	},

	getOpkgPackage: function() {
		return 'sequans-lte';
	},

	isFloating: function() {
		return true;
	},

	isVirtual: function() {
		return true;
	},

	getDevices: function() {
		return null;
	},

	containsDevice: function(ifname) {
		return (network.getIfnameOf(ifname) == this.getIfname());
	},

	renderFormOptions: function(s) {
		var o;

		o = s.taboption('general', form.Value, 'apn', _('APN'));
		o.validate = function(section_id, value) {
			if (value == null || value == '')
				return true;
			if (!/^[a-zA-Z0-9\-.]*[a-zA-Z0-9]$/.test(value))
				return _('Invalid APN provided');
			return true;
		};

		o = s.taboption('general', form.ListValue, 'pdptype', _('PDP Type'));
		o.value('IP', 'IPv4');
		o.value('IPV4V6', 'IPv4/IPv6');
		o.value('IPV6', 'IPv6');
		o.default = 'IP';

		o = s.taboption('general', form.Value, 'pincode', _('PIN'));
		o.datatype = 'and(uinteger,minlength(4),maxlength(8))';
		o.password = true;
	}
});
