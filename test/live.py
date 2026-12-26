#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Checks Lumen's default gestures on the running X11 desktop, with a virtual touchpad.

Start with nothing open on top of the desktop. It opens and closes the overview and Lumen, and
leaves windows alone. The headless suites have no touchpad, so they cannot check this part.
"""
import ctypes
import subprocess
import sys
from ctypes import POINTER, Structure, byref, c_int, c_ubyte, c_ulong, c_void_p

from touchpad import Touchpad, swipe


class EventMask(Structure):
    _fields_ = [('deviceid', c_int), ('mask_len', c_int), ('mask', POINTER(c_ubyte))]


x11 = ctypes.CDLL('libX11.so.6')
xi = ctypes.CDLL('libXi.so.6')
x11.XOpenDisplay.restype = c_void_p
x11.XDefaultRootWindow.argtypes = [c_void_p]
x11.XDefaultRootWindow.restype = c_ulong
x11.XSync.argtypes = [c_void_p, c_int]
xi.XIGrabDevice.argtypes = [c_void_p, c_int, c_ulong, c_ulong, c_ulong, c_int, c_int, c_int,
                            POINTER(EventMask)]
xi.XIUngrabDevice.argtypes = [c_void_p, c_int, c_ulong]
display = x11.XOpenDisplay(None)


def something_open():
    """The shell holds the pointer while the overview or Lumen is open."""
    pointer = 2
    mask = EventMask(pointer, 1, (c_ubyte * 1)(0))
    root = x11.XDefaultRootWindow(display)
    held = xi.XIGrabDevice(display, pointer, root, 0, 0, 1, 1, 1, byref(mask)) != 0
    if not held:
        xi.XIUngrabDevice(display, pointer, 0)
    x11.XSync(display, 0)
    return held


def overview_open():
    return 'true' in subprocess.run(
        ['gdbus', 'call', '--session', '-d', 'org.gnome.Shell', '-o', '/org/gnome/Shell', '-m',
         'org.freedesktop.DBus.Properties.Get', 'org.gnome.Shell', 'OverviewActive'],
        capture_output=True, text=True, check=True).stdout


STEPS = [
    # gesture, overview open, Lumen open
    ('up-3', True, False),       # all windows
    ('down-3', False, False),    # back
    ('down-4', False, True),     # search
    ('up-4', False, True),       # clipboard
    ('up-4', False, False),      # closed
    ('down-4', False, True),     # search
    ('up-3', True, False),       # all windows
    ('up-4', False, True),       # clipboard
    ('up-4', False, False),      # closed
]

if something_open():
    sys.exit('Close what is open first.')
touchpad = Touchpad()
failed = False
try:
    for name, *expected in STEPS:
        direction, fingers = name.split('-')
        touchpad.move(swipe(direction, int(fingers)))
        overview = overview_open()
        found = [overview, something_open() and not overview]
        failed |= found != expected
        print('ok' if found == expected else 'not ok', '-', name,
              '' if found == expected else f'(overview, Lumen: {found}, not {expected})')
        if found != expected:
            break
finally:
    touchpad.close()
sys.exit(failed)
