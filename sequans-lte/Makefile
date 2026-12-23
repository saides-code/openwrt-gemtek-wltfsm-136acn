include $(TOPDIR)/rules.mk

PKG_NAME:=sequans-lte
PKG_VERSION:=0.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0-only

include $(INCLUDE_DIR)/package.mk

define Package/sequans-lte
  SECTION:=net
  CATEGORY:=Network
  TITLE:=Sequans LTE module support (Gemtek WLTFSM-136ACN)
  DEPENDS:=+kmod-kthp +kmod-usb-net-cdc-ether +kmod-usb-acm +kmod-loop +losetup +coreutils-stty
  PKGARCH:=all
endef

define Package/sequans-lte/description
  netifd protocol "sequans" for the internal Sequans LTE module.
  The proprietary module firmware and daemon are NOT included: they are
  used read-only from the stock firmware kept in the "Kernel2" partition.
endef

define Package/luci-proto-sequans
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=6. Protocols
  TITLE:=LuCI support for the Sequans LTE protocol
  DEPENDS:=+sequans-lte +luci-base
  PKGARCH:=all
endef

define Build/Compile
endef

define Package/sequans-lte/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/lib/netifd/proto $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/sequans-lte $(1)/usr/sbin/sequans-lte
	$(INSTALL_BIN) ./files/sequans.proto $(1)/lib/netifd/proto/sequans.sh
	$(INSTALL_BIN) ./files/sequans-lte.defaults $(1)/etc/uci-defaults/90-sequans-lte
endef

define Package/luci-proto-sequans/install
	$(INSTALL_DIR) $(1)/www/luci-static/resources/protocol
	$(INSTALL_DATA) ./files/sequans.js $(1)/www/luci-static/resources/protocol/sequans.js
endef

$(eval $(call BuildPackage,sequans-lte))
$(eval $(call BuildPackage,luci-proto-sequans))
