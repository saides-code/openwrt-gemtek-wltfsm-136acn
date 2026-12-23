include $(TOPDIR)/rules.mk

PKG_NAME:=ltesignal
PKG_VERSION:=0.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-or-later

include $(INCLUDE_DIR)/package.mk

define Package/ltesignal
  SECTION:=net
  CATEGORY:=Network
  TITLE:=LTE signal meter -> LEDs (Gemtek WLTFSM-136ACN)
  DEPENDS:=+sequans-lte
  PKGARCH:=all
endef

define Package/ltesignal/description
  Reads RSRP and registration state of the LTE module via AT (CESQ/CEREG) and
  drives the 7 signal LEDs directly (antenna + bars 1..4), plain on/off.
  Thresholds and LED assignment configurable via UCI.
endef

define Package/ltesignal/conffiles
/etc/config/ltesignal
endef

define Package/luci-app-ltesignal
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=LuCI config for the LTE signal LED meter
  DEPENDS:=+ltesignal +luci-base
  PKGARCH:=all
endef

define Package/luci-app-ltesignal/description
  LuCI page to configure ltesignal: on/off, poll interval, RSRP thresholds
  and the assignment of each LED (antenna + bars 1..4).
endef

define Build/Compile
endef

define Package/ltesignal/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/init.d $(1)/etc/config
	$(INSTALL_BIN) ./files/ltesignal $(1)/usr/sbin/ltesignal
	$(INSTALL_BIN) ./files/ltesignal.init $(1)/etc/init.d/ltesignal
	$(INSTALL_CONF) ./files/ltesignal.config $(1)/etc/config/ltesignal
endef

define Package/luci-app-ltesignal/install
	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/ltesignal
	$(INSTALL_DATA) ./files/ltesignal-config.js $(1)/www/luci-static/resources/view/ltesignal/config.js
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./files/luci-app-ltesignal.menu.json $(1)/usr/share/luci/menu.d/luci-app-ltesignal.json
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/luci-app-ltesignal.acl.json $(1)/usr/share/rpcd/acl.d/luci-app-ltesignal.json
endef

$(eval $(call BuildPackage,ltesignal))
$(eval $(call BuildPackage,luci-app-ltesignal))
