#!/bin/bash
#
# Build the OpenWrt image for the Gemtek WLTFSM-136ACN.
#
# This applies the device support (device tree, mt7621.mk Device block,
# board.d / sysupgrade / uboot-envtools entries) and the optional LTE/RF
# packages to an existing OpenWrt checkout, then builds the complete image.
# Every step is idempotent, so it is safe to re-run.
#
# For a pure, upstream-style device image (no LTE/RF applications), apply only
# steps 1-2 and 4 and skip the package steps (3 and the package lists in 5).
#
# Usage:
#   OPENWRT=/path/to/openwrt ./build.sh
#
#   OPENWRT   path to an OpenWrt source checkout (24.10 or later) that has
#             already run `./scripts/feeds update -a && ./scripts/feeds install -a`.
#             Defaults to ~/openwrt.
#
# The toolchain also writes the path of the checkout into a few binaries: to
# publish the images, build outside your home directory (it has your user name).
#
# Source files are taken from this script's own directory, so run it from
# anywhere. Output images land in $OPENWRT/bin/targets/ramips/mt7621/.
#
set -e
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

SRC="$(cd "$(dirname "$0")" && pwd)"
OPENWRT="${OPENWRT:-$HOME/openwrt}"
DEV=gemtek_wltfsm-136acn

if [ ! -f "$OPENWRT/rules.mk" ]; then
	echo "OpenWrt checkout not found at: $OPENWRT" >&2
	echo "Set OPENWRT=/path/to/openwrt (see the header of this script)." >&2
	exit 1
fi
cd "$OPENWRT"

# 1) device tree
cp "$SRC/files/mt7621_${DEV}.dts" target/linux/ramips/dts/

# 2) Device block in mt7621.mk (replace in place, so snippet changes apply)
MK=target/linux/ramips/image/mt7621.mk
sed -i "/^define Device\/${DEV}$/,/^TARGET_DEVICES += ${DEV}$/d" "$MK"
sed -n '/^define Device/,/^TARGET_DEVICES/p' "$SRC/files/mt7621.mk.snippet" | sed 's/\r$//' >> "$MK"

# 3) optional LTE/RF packages (copied into package/; alternatively add this
#    directory as a feed). Each is self-contained and GPL; none ships
#    proprietary modem firmware (that is read at runtime from the stock bank).
for pkg in kthp sequans-lte luci-app-rfanalyzer ltesignal; do
	rm -rf "package/$pkg"
	cp -r "$SRC/$pkg" "package/$pkg"
	# normalise line endings in case the tree was edited on Windows
	find "package/$pkg" -type f -print0 | xargs -0 -r sed -i 's/\r$//'
done

# 4) board.d / sysupgrade / uboot-envtools entries (idempotent)
NET=target/linux/ramips/mt7621/base-files/etc/board.d/02_network
grep -q "gemtek,wltfsm-136acn" "$NET" || sed -i '0,/^\tasiarf,ap7621-nv1|\\$/s//\tgemtek,wltfsm-136acn)\n\t\tucidef_set_interface_lan "lan1 lan2"\n\t\t;;\n&/' "$NET"

# the bootloader boots the bank set by mtddevnum: 5 = firmware (OpenWrt), 6 = Kernel2 (stock)
UP=target/linux/ramips/mt7621/base-files/lib/upgrade/platform.sh
grep -q "gemtek,wltfsm-136acn" "$UP" || sed -i '0,/^\tzyxel,lte3301-plus|\\$/s//\tgemtek,wltfsm-136acn)\n\t\tif [ "$(fw_printenv -n mtddevnum 2>\/dev\/null)" != "5" ]; then\n\t\t\tfw_setenv mtddevnum 5 || exit 1\n\t\tfi\n\t\tnand_do_upgrade "$1"\n\t\t;;\n&/' "$UP"

ENV=package/boot/uboot-envtools/files/ramips
grep -q "gemtek,wltfsm-136acn" "$ENV" || sed -i '0,/^alfa-network,ac1200rm|\\$/s//gemtek,wltfsm-136acn)\n\tubootenv_add_uci_config "\/dev\/mtd3" "0x0" "0x20000" "0x20000"\n\tubootenv_add_uci_config "\/dev\/mtd4" "0x0" "0x20000" "0x20000"\n\t;;\n&/' "$ENV"

# 5) configuration
cfg() { grep -q "^$1" .config || echo "$1" >> .config; }
cfg CONFIG_TARGET_ramips=y
cfg CONFIG_TARGET_ramips_mt7621=y
sed -i "/CONFIG_TARGET_ramips_mt7621_DEVICE_${DEV}\b/d" .config
echo "CONFIG_TARGET_ramips_mt7621_DEVICE_${DEV}=y" >> .config

# the stock LTE binaries (run in a chroot) are hard-float: the kernel needs the FPU emulator
K=target/linux/ramips/mt7621/config-6.6
if [ -f "$K" ]; then
	sed -i "/CONFIG_MIPS_FP_SUPPORT/d" "$K"
	echo CONFIG_MIPS_FP_SUPPORT=y >> "$K"
fi

# avoid the openssl vs mbedtls conflict (use the mbedtls LuCI/SSL stack)
sed -i -E "/^CONFIG_PACKAGE_(luci|luci-ssl|luci-ssl-openssl|libustream-openssl)=y/d" .config

# packages: device support, LuCI/SSL, LTE control + diagnostics, and USB/LTE helpers
for p in kmod-kthp sequans-lte luci-proto-sequans luci-app-rfanalyzer ltesignal luci-app-ltesignal \
         uboot-envtools luci-ssl luci-app-firewall \
         luci-proto-qmi luci-proto-mbim luci-proto-ncm luci-proto-3g luci-proto-ipv6 \
         comgt comgt-ncm usbutils \
         kmod-usb-net-cdc-ether kmod-usb-acm kmod-usb-serial kmod-usb-serial-option \
         nand-utils ubi-utils kmod-loop losetup \
         ethtool ip-full squashfs-tools-unsquashfs; do
	cfg "CONFIG_PACKAGE_$p=y"
done

# do not write the user and host name of the build machine into the kernel
# (they would be visible in /proc/version and in every published image)
sed -i -E "/^(# )?CONFIG_KERNEL_BUILD_(USER|DOMAIN)[= ]/d" .config
echo 'CONFIG_KERNEL_BUILD_USER="builder"' >> .config
echo 'CONFIG_KERNEL_BUILD_DOMAIN="buildhost"' >> .config

# full Wi-Fi: wpad-mbedtls (WPA3, 802.11r/k/v/w) and usteer (band steering) with its LuCI page
sed -i -E "/^(# )?CONFIG_PACKAGE_wpad-basic-mbedtls[= ]/d; /^(# )?CONFIG_PACKAGE_wpad-mbedtls[= ]/d" .config
echo "# CONFIG_PACKAGE_wpad-basic-mbedtls is not set" >> .config
for p in wpad-mbedtls usteer luci-app-usteer; do
	sed -i "/^# CONFIG_PACKAGE_$p is not set/d" .config
	cfg "CONFIG_PACKAGE_$p=y"
done

make defconfig >/dev/null

# 6) build
make -j"$(nproc)"

OUT=bin/targets/ramips/mt7621
echo
echo "Images:"
ls -l "$OUT"/*${DEV}*.bin
