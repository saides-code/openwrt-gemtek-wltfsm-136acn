# kthp

A clean, GPL-2.0 re-implementation of the **Sequans THP (Trivial Host
Protocol)** pass-through character driver for modern Linux kernels.

The Sequans SQN3220 modem exchanges control messages with its user-space daemon
(`sequansd`) as raw 802.3 frames. The original vendor kernel module targets
Linux 2.6.36; this one reproduces the same behaviour on current kernels, written
from the observed protocol (no vendor code).

Builds the kernel module package **`kmod-kthp`** (`/dev/thp`):

- `write(/dev/thp)` sends the payload as an 802.3 frame to the modem MAC.
- `read(/dev/thp)` returns the payload of frames addressed to the host MAC.

It follows the modem's network interface across USB re-enumeration, and
allocates its character-device major **dynamically** (a fixed major collides
with UBI when booting from NAND).

## Module parameter

- `ethdev` - name of the modem's network interface (default `eth0`). The
  `sequans-lte` package loads the module with the right interface.

## Dependencies

Kernel module only; used by `sequans-lte`.

## License

GPL-2.0.
