include $(TOPDIR)/rules.mk
include $(INCLUDE_DIR)/kernel.mk

PKG_NAME:=kthp
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk

define KernelPackage/kthp
  SUBMENU:=Network Devices
  TITLE:=Sequans THP pass-through
  FILES:=$(PKG_BUILD_DIR)/kthp.ko
endef

define Build/Compile
	$(KERNEL_MAKE) M="$(PKG_BUILD_DIR)" modules
endef

$(eval $(call KernelPackage,kthp))
