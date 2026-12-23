/* Read descriptors only. QEMU owns all claiming, detaching and resetting. */
#include <libusb.h>
#include <stdbool.h>
#include <stdio.h>

static bool protected_class(unsigned cls, unsigned sub, unsigned proto)
{
    return cls == LIBUSB_CLASS_HID || cls == LIBUSB_CLASS_HUB ||
           (cls == 0xff && sub == 0x42 && proto == 1); /* Android debug interface */
}

static bool allowed(libusb_device *dev, const struct libusb_device_descriptor *desc)
{
    if (!desc->bNumConfigurations || protected_class(desc->bDeviceClass,
            desc->bDeviceSubClass, desc->bDeviceProtocol)) return false;
    for (int i = 0; i < desc->bNumConfigurations; ++i) {
        struct libusb_config_descriptor *cfg;
        if (libusb_get_config_descriptor(dev, i, &cfg)) return false;
        bool ok = cfg->bNumInterfaces > 0;
        for (int j = 0; ok && j < cfg->bNumInterfaces; ++j) {
            const struct libusb_interface *it = &cfg->interface[j];
            if (!it->num_altsetting) ok = false;
            for (int k = 0; ok && k < it->num_altsetting; ++k) {
                const struct libusb_interface_descriptor *a = &it->altsetting[k];
                ok = !protected_class(a->bInterfaceClass, a->bInterfaceSubClass, a->bInterfaceProtocol);
            }
        }
        libusb_free_config_descriptor(cfg);
        if (!ok) return false;
    }
    return true;
}

static void string_field(libusb_device_handle *handle, unsigned char index)
{
    unsigned char text[256];
    int n = handle && index ? libusb_get_string_descriptor_ascii(handle, index, text, sizeof(text)) : 0;
    putchar('"');
    for (int i = 0; i < n; ++i) printf("\\u%04x", (unsigned)text[i]);
    putchar('"');
}

int main(void)
{
    libusb_context *ctx = NULL;
    libusb_device **devices;
    if (libusb_init(&ctx)) return 1;
    ssize_t count = libusb_get_device_list(ctx, &devices);
    if (count < 0) { libusb_exit(ctx); return 2; }
    for (ssize_t i = 0; i < count; ++i) {
        libusb_device *dev = devices[i];
        struct libusb_device_descriptor desc;
        unsigned bus = libusb_get_bus_number(dev), addr = libusb_get_device_address(dev);
        if (!bus || !addr || libusb_get_device_descriptor(dev, &desc) || !allowed(dev, &desc)) continue;
        libusb_device_handle *handle = NULL;
        int result = libusb_open(dev, &handle);
        if (result == LIBUSB_ERROR_NO_DEVICE) continue;
        if (result) handle = NULL;
        printf("{\"bus\":%u,\"addr\":%u,\"vid\":%u,\"pid\":%u,\"speed\":%d,\"access\":%d,\"name\":",
               bus, addr, (unsigned)desc.idVendor, (unsigned)desc.idProduct,
               libusb_get_device_speed(dev), result);
        string_field(handle, desc.iProduct);
        printf(",\"serial\":");
        string_field(handle, desc.iSerialNumber);
        puts("}");
        if (handle) libusb_close(handle);
    }
    libusb_free_device_list(devices, 1);
    libusb_exit(ctx);
    return 0;
}
