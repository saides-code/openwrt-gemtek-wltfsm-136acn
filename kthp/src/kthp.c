// SPDX-License-Identifier: GPL-2.0
/*
 * kthp - Sequans THP (Trivial Host Protocol) pass-through.
 *
 * Re-implementation for modern kernels of the vendor module (2.6.36, GPL)
 * found in the stock Linkem/Gemtek firmware, from its observed behaviour.
 *
 * write(/dev/thp): payload is sent as an 802.3 frame to the modem MAC.
 * read(/dev/thp):  returns the payload of 802.3 frames sent to the host MAC.
 */
#include <linux/cdev.h>
#include <linux/device.h>
#include <linux/etherdevice.h>
#include <linux/module.h>
#include <linux/netdevice.h>
#include <linux/poll.h>
#include <linux/proc_fs.h>
#include <linux/seq_file.h>
#include <linux/uaccess.h>

#define THP_QUEUE_MAX	256

static const u8 host_mac[ETH_ALEN] = { 0x00, 0x16, 0x08, 0xff, 0x00, 0x01 };
static const u8 modem_mac[ETH_ALEN] = { 0x00, 0x16, 0x08, 0xff, 0x00, 0x00 };

static char *ethdev = "eth0";
module_param(ethdev, charp, 0444);
MODULE_PARM_DESC(ethdev, "network interface of the LTE modem");

static DEFINE_MUTEX(thp_lock);		/* protects thp_dev */
static struct net_device *thp_dev;
static struct sk_buff_head thp_queue;
static DECLARE_WAIT_QUEUE_HEAD(thp_wait);
static unsigned long thp_busy;

static struct class *thp_class;
static struct cdev thp_cdev;
static struct proc_dir_entry *thp_proc;
static dev_t thp_devt;		/* major assigned dynamically (see kthp_init) */

static int thp_rcv(struct sk_buff *skb, struct net_device *dev,
		   struct packet_type *pt, struct net_device *orig_dev)
{
	struct sk_buff *copy;

	if (dev != READ_ONCE(thp_dev) || skb->protocol != htons(ETH_P_802_2) ||
	    !ether_addr_equal(eth_hdr(skb)->h_dest, host_mac))
		goto out;

	copy = skb_copy(skb, GFP_ATOMIC);
	if (!copy)
		goto out;
	if (skb_queue_len(&thp_queue) >= THP_QUEUE_MAX)
		kfree_skb(skb_dequeue(&thp_queue));
	skb_queue_tail(&thp_queue, copy);
	wake_up_interruptible(&thp_wait);
out:
	kfree_skb(skb);
	return 0;
}

static struct packet_type thp_packet_type = {
	.type = cpu_to_be16(ETH_P_ALL),
	.func = thp_rcv,
};

static ssize_t thp_read(struct file *file, char __user *buf, size_t count,
			loff_t *ppos)
{
	struct sk_buff *skb;
	ssize_t len;

	while (!(skb = skb_dequeue(&thp_queue))) {
		if (file->f_flags & O_NONBLOCK)
			return -EAGAIN;
		if (wait_event_interruptible(thp_wait,
					     !skb_queue_empty(&thp_queue)))
			return -ERESTARTSYS;
	}

	len = min_t(size_t, count, skb->len);
	if (copy_to_user(buf, skb->data, len))
		len = -EFAULT;
	kfree_skb(skb);
	return len;
}

static ssize_t thp_write(struct file *file, const char __user *buf,
			 size_t count, loff_t *ppos)
{
	struct net_device *dev;
	struct sk_buff *skb;
	struct ethhdr *eth;
	ssize_t ret;

	mutex_lock(&thp_lock);
	dev = thp_dev;
	if (dev)
		dev_hold(dev);
	mutex_unlock(&thp_lock);
	if (!dev)
		return -ENODEV;

	ret = -ENETDOWN;
	if (!(dev->flags & IFF_UP))
		goto out;
	ret = -EMSGSIZE;
	if (count > dev->mtu)
		goto out;
	ret = -ENOMEM;
	skb = alloc_skb(LL_RESERVED_SPACE(dev) + count + dev->needed_tailroom,
			GFP_KERNEL);
	if (!skb)
		goto out;
	skb_reserve(skb, LL_RESERVED_SPACE(dev));
	ret = -EFAULT;
	skb_reset_network_header(skb);
	if (copy_from_user(skb_put(skb, count), buf, count)) {
		kfree_skb(skb);
		goto out;
	}

	eth = skb_push(skb, ETH_HLEN);
	ether_addr_copy(eth->h_dest, modem_mac);
	ether_addr_copy(eth->h_source, host_mac);
	eth->h_proto = htons(count);	/* 802.3 length field */
	skb_reset_mac_header(skb);
	skb->protocol = htons(ETH_P_802_2);
	skb->dev = dev;
	dev_queue_xmit(skb);
	ret = count;
out:
	dev_put(dev);
	return ret;
}

static __poll_t thp_poll(struct file *file, poll_table *wait)
{
	poll_wait(file, &thp_wait, wait);
	return skb_queue_empty(&thp_queue) ? 0 : EPOLLIN | EPOLLRDNORM;
}

static int thp_open(struct inode *inode, struct file *file)
{
	return test_and_set_bit(0, &thp_busy) ? -EBUSY : 0;
}

static int thp_release(struct inode *inode, struct file *file)
{
	skb_queue_purge(&thp_queue);
	clear_bit(0, &thp_busy);
	return 0;
}

static const struct file_operations thp_fops = {
	.owner = THIS_MODULE,
	.open = thp_open,
	.release = thp_release,
	.read = thp_read,
	.write = thp_write,
	.poll = thp_poll,
};

/*
 * The modem drops off the USB bus and comes back, so follow the interface
 * across register/unregister events (the vendor module attached only once).
 */
static int thp_netdev_event(struct notifier_block *nb, unsigned long event,
			    void *ptr)
{
	struct net_device *dev = netdev_notifier_info_to_dev(ptr);

	if (!net_eq(dev_net(dev), &init_net))
		return NOTIFY_DONE;

	mutex_lock(&thp_lock);
	if ((event == NETDEV_REGISTER || event == NETDEV_CHANGENAME) &&
	    !thp_dev && !strcmp(dev->name, ethdev)) {
		dev_hold(dev);
		dev_set_promiscuity(dev, 1);
		WRITE_ONCE(thp_dev, dev);
		pr_info("kthp: attached to %s\n", dev->name);
	} else if (event == NETDEV_UNREGISTER && dev == thp_dev) {
		WRITE_ONCE(thp_dev, NULL);
		dev_set_promiscuity(dev, -1);
		dev_put(dev);
		pr_info("kthp: detached from %s\n", dev->name);
	}
	mutex_unlock(&thp_lock);
	return NOTIFY_DONE;
}

static struct notifier_block thp_notifier = {
	.notifier_call = thp_netdev_event,
};

static int iface_name_show(struct seq_file *m, void *v)
{
	mutex_lock(&thp_lock);
	if (thp_dev)
		seq_puts(m, thp_dev->name);
	mutex_unlock(&thp_lock);
	return 0;
}

static int drvrev_show(struct seq_file *m, void *v)
{
	seq_puts(m, "2.1.001");
	return 0;
}

static int __init kthp_init(void)
{
	struct device *d;
	int ret;

	skb_queue_head_init(&thp_queue);

	/*
	 * Dynamic major: a fixed major (previously 251) collides with drivers
	 * already present when booting from NAND (ubi0 takes 251), and insmod
	 * fails with -EBUSY. From initramfs the major was free, from here it is
	 * not. The /dev/thp node is created by device_create via hotplug anyway,
	 * with the assigned major.
	 */
	ret = alloc_chrdev_region(&thp_devt, 0, 1, "thp");
	if (ret)
		return ret;
	cdev_init(&thp_cdev, &thp_fops);
	ret = cdev_add(&thp_cdev, thp_devt, 1);
	if (ret)
		goto err_region;
	thp_class = class_create("thp");
	if (IS_ERR(thp_class)) {
		ret = PTR_ERR(thp_class);
		goto err_cdev;
	}
	d = device_create(thp_class, NULL, thp_devt, NULL, "thp");
	if (IS_ERR(d)) {
		ret = PTR_ERR(d);
		goto err_class;
	}
	ret = -ENOMEM;
	thp_proc = proc_mkdir("kthp", NULL);
	if (!thp_proc)
		goto err_device;
	if (!proc_create_single("iface_name", 0444, thp_proc, iface_name_show) ||
	    !proc_create_single("drvrev", 0444, thp_proc, drvrev_show))
		goto err_proc;

	dev_add_pack(&thp_packet_type);
	ret = register_netdevice_notifier(&thp_notifier);
	if (ret)
		goto err_pack;
	return 0;

err_pack:
	dev_remove_pack(&thp_packet_type);
err_proc:
	proc_remove(thp_proc);
err_device:
	device_destroy(thp_class, thp_devt);
err_class:
	class_destroy(thp_class);
err_cdev:
	cdev_del(&thp_cdev);
err_region:
	unregister_chrdev_region(thp_devt, 1);
	return ret;
}

static void __exit kthp_exit(void)
{
	/* replays UNREGISTER for existing devices, dropping our reference */
	unregister_netdevice_notifier(&thp_notifier);
	dev_remove_pack(&thp_packet_type);
	proc_remove(thp_proc);
	device_destroy(thp_class, thp_devt);
	class_destroy(thp_class);
	cdev_del(&thp_cdev);
	unregister_chrdev_region(thp_devt, 1);
	skb_queue_purge(&thp_queue);
}

module_init(kthp_init);
module_exit(kthp_exit);
MODULE_DESCRIPTION("Sequans THP pass-through");
MODULE_LICENSE("GPL");
