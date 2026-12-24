#
# luci-app-rfanalyzer: LuCI "RF Analysis" page for the Gemtek WLTFSM-136ACN.
# LTE spectrum/signal (Sequans SQN3220, 3.5 GHz) via sequans-lte + WiFi scan.
#
# Standalone package (does not use luci.mk): installs the JS view, menu, ACL
# and rpcd backend by hand, so it builds in the buildroot without the luci
# applications feed.
#
include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-rfanalyzer
PKG_VERSION:=1
PKG_RELEASE:=2
PKG_LICENSE:=GPL-2.0-or-later
PKG_MAINTAINER:=Linkem OpenWrt project

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-rfanalyzer
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=RF Analysis (LTE spectrum + WiFi scan)
  DEPENDS:=+luci-base +rpcd-mod-iwinfo +iw +sequans-lte
  PKGARCH:=all
endef

define Package/luci-app-rfanalyzer/description
  LuCI page for the router's RF diagnostics: FFT spectrum waterfall of the
  3.5 GHz LTE module, per-antenna PHY measurements (RSRP/noise/CINR/SINR),
  LTE cell scan and scan of nearby WiFi networks. All read-only.
endef

define Build/Prepare
endef

define Build/Compile
endef

define Package/luci-app-rfanalyzer/install
	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/rfanalyzer
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/rfanalyzer/rf.js \
		$(1)/www/luci-static/resources/view/rfanalyzer/rf.js
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./root/usr/share/luci/menu.d/luci-app-rfanalyzer.json \
		$(1)/usr/share/luci/menu.d/luci-app-rfanalyzer.json
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./root/usr/share/rpcd/acl.d/luci-app-rfanalyzer.json \
		$(1)/usr/share/rpcd/acl.d/luci-app-rfanalyzer.json
	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./root/usr/libexec/rpcd/luci.rfanalyzer \
		$(1)/usr/libexec/rpcd/luci.rfanalyzer
endef

$(eval $(call BuildPackage,luci-app-rfanalyzer))
