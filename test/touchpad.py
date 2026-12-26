#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Makes real gestures with a virtual touchpad on the running desktop.

    python3 test/touchpad.py GESTURE...

GESTURE is a direction and a number of fingers, such as up-3 or down-4.
Needs write access to /dev/uinput. The touchpad disappears when the script ends.
"""
import fcntl
import os
import struct
import sys
import time

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
ABS_X, ABS_Y, SLOT, MT_X, MT_Y, TRACKING = 0, 1, 0x2f, 0x35, 0x36, 0x39
BTN_LEFT, BTN_TOUCH = 0x110, 0x14a
BTN_TOOL = {1: 0x145, 2: 0x14d, 3: 0x14e, 4: 0x14f}
UI_DEV_CREATE, UI_DEV_DESTROY, UI_DEV_SETUP, UI_ABS_SETUP = \
    0x5501, 0x5502, 0x405c5503, 0x401c5504
UI_SET_EVBIT, UI_SET_KEYBIT, UI_SET_ABSBIT, UI_SET_PROPBIT = \
    0x40045564, 0x40045565, 0x40045567, 0x4004556e
WIDTH, HEIGHT, RESOLUTION = 3000, 2000, 30   # 100 x 67 mm


class Touchpad:
    def __init__(self):
        self.fd = os.open('/dev/uinput', os.O_WRONLY | os.O_NONBLOCK)
        for kind in (EV_KEY, EV_ABS):
            fcntl.ioctl(self.fd, UI_SET_EVBIT, kind)
        for key in (BTN_LEFT, BTN_TOUCH, *BTN_TOOL.values()):
            fcntl.ioctl(self.fd, UI_SET_KEYBIT, key)
        for prop in (0, 2):   # pointer, buttonpad
            fcntl.ioctl(self.fd, UI_SET_PROPBIT, prop)
        for axis, top, resolution in ((ABS_X, WIDTH, RESOLUTION), (ABS_Y, HEIGHT, RESOLUTION),
                                      (SLOT, 4, 0), (MT_X, WIDTH, RESOLUTION),
                                      (MT_Y, HEIGHT, RESOLUTION), (TRACKING, 65535, 0)):
            fcntl.ioctl(self.fd, UI_SET_ABSBIT, axis)
            fcntl.ioctl(self.fd, UI_ABS_SETUP,
                        struct.pack('Hxxiiiiii', axis, 0, 0, top, 0, 0, resolution))
        fcntl.ioctl(self.fd, UI_DEV_SETUP,
                    struct.pack('HHHH80sI', 3, 0x1234, 0x5678, 1, b'Lumen test touchpad', 0))
        fcntl.ioctl(self.fd, UI_DEV_CREATE)
        self.next_id = 1
        time.sleep(2)   # The desktop needs a moment to set it up.

    def _emit(self, *events):
        for event in (*events, (EV_SYN, 0, 0)):
            os.write(self.fd, struct.pack('llHHi', 0, 0, *event))

    def move(self, path, steps=40):
        """path(progress) gives the position of each finger."""
        fingers = len(path(0))
        for step in range(steps + 1):
            points = path(step / steps)
            events = []
            for slot, (x, y) in enumerate(points):
                events.append((EV_ABS, SLOT, slot))
                if step == 0:
                    events.append((EV_ABS, TRACKING, self.next_id))
                    self.next_id += 1
                events += [(EV_ABS, MT_X, int(x)), (EV_ABS, MT_Y, int(y))]
            if step == 0:
                events += [(EV_KEY, BTN_TOUCH, 1), (EV_KEY, BTN_TOOL[fingers], 1)]
            events += [(EV_ABS, ABS_X, int(points[0][0])), (EV_ABS, ABS_Y, int(points[0][1]))]
            self._emit(*events)
            time.sleep(0.012)
        events = []
        for slot in range(fingers):
            events += [(EV_ABS, SLOT, slot), (EV_ABS, TRACKING, -1)]
        self._emit(*events, (EV_KEY, BTN_TOUCH, 0), (EV_KEY, BTN_TOOL[fingers], 0))
        time.sleep(1.2)

    def close(self):
        fcntl.ioctl(self.fd, UI_DEV_DESTROY)
        os.close(self.fd)


def swipe(direction, fingers):
    dx, dy = {'up': (0, -1), 'down': (0, 1), 'left': (-1, 0), 'right': (1, 0)}[direction]
    return lambda t: [(1500 + (i - (fingers - 1) / 2) * 450 + dx * (t - 0.5) * 1000,
                       1000 + dy * (t - 0.5) * 1000) for i in range(fingers)]


if __name__ == '__main__':
    gestures = [name.split('-') for name in sys.argv[1:]]
    if not gestures:
        sys.exit(__doc__)
    touchpad = Touchpad()
    try:
        for direction, count in gestures:
            touchpad.move(swipe(direction, int(count)))
    finally:
        touchpad.close()
