#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
"""Prints touchpad swipes on X11, where GNOME Shell 46 does not receive them.

One line for each event:

    ready
    begin FINGERS TIME X Y
    update FINGERS TIME X Y DX DY
    end FINGERS TIME X Y

It reads swipes only, never keys or pointer movement, and exits when its input closes.
"""
import ctypes
import os
import select
import sys
from ctypes import POINTER, Structure, byref, c_char_p, c_double, c_int, c_ubyte, c_uint, \
    c_ulong, c_void_p

GENERIC_EVENT = 35
ALL_DEVICES = 0
GRAB_ASYNC = 1
ANY_MODIFIER = -(1 << 31)
PHASES = {30: 'begin', 31: 'update', 32: 'end'}


class EventMask(Structure):
    _fields_ = [('deviceid', c_int), ('mask_len', c_int), ('mask', POINTER(c_ubyte))]


class GrabModifiers(Structure):
    _fields_ = [('modifiers', c_int), ('status', c_int)]


class Cookie(Structure):
    _fields_ = [('type', c_int), ('serial', c_ulong), ('send_event', c_int),
                ('display', c_void_p), ('extension', c_int), ('evtype', c_int),
                ('cookie', c_uint), ('data', c_void_p)]


class Event(ctypes.Union):
    _fields_ = [('type', c_int), ('cookie', Cookie), ('pad', ctypes.c_long * 24)]


class SwipeEvent(Structure):
    # The start of XIGestureSwipeEvent; the rest is not needed.
    _fields_ = [('type', c_int), ('serial', c_ulong), ('send_event', c_int),
                ('display', c_void_p), ('extension', c_int), ('evtype', c_int),
                ('time', c_ulong), ('deviceid', c_int), ('sourceid', c_int),
                ('fingers', c_int), ('root', c_ulong), ('event', c_ulong), ('child', c_ulong),
                ('root_x', c_double), ('root_y', c_double),
                ('event_x', c_double), ('event_y', c_double), ('dx', c_double), ('dy', c_double),
                ('raw_dx', c_double), ('raw_dy', c_double)]


class ErrorEvent(Structure):
    _fields_ = [('type', c_int), ('display', c_void_p), ('resourceid', c_ulong),
                ('serial', c_ulong), ('error_code', c_ubyte), ('request_code', c_ubyte),
                ('minor_code', c_ubyte)]


ErrorHandler = ctypes.CFUNCTYPE(c_int, c_void_p, POINTER(ErrorEvent))


def load():
    x11 = ctypes.CDLL('libX11.so.6')
    xi = ctypes.CDLL('libXi.so.6')
    x11.XOpenDisplay.argtypes = [c_char_p]
    x11.XOpenDisplay.restype = c_void_p
    x11.XDefaultRootWindow.argtypes = [c_void_p]
    x11.XDefaultRootWindow.restype = c_ulong
    x11.XQueryExtension.argtypes = [c_void_p, c_char_p] + [POINTER(c_int)] * 3
    x11.XSetErrorHandler.argtypes = [ErrorHandler]
    x11.XSetErrorHandler.restype = c_void_p
    x11.XSync.argtypes = [c_void_p, c_int]
    x11.XPending.argtypes = [c_void_p]
    x11.XConnectionNumber.argtypes = [c_void_p]
    x11.XNextEvent.argtypes = [c_void_p, POINTER(Event)]
    x11.XGetEventData.argtypes = [c_void_p, POINTER(Cookie)]
    x11.XFreeEventData.argtypes = [c_void_p, POINTER(Cookie)]
    xi.XIQueryVersion.argtypes = [c_void_p, POINTER(c_int), POINTER(c_int)]
    xi.XIGrabSwipeGestureBegin.argtypes = [
        c_void_p, c_int, c_ulong, c_int, c_int, c_int, POINTER(EventMask), c_int,
        POINTER(GrabModifiers)]
    xi.XIUngrabDevice.argtypes = [c_void_p, c_int, c_ulong]
    return x11, xi


def event_mask(types):
    bits = (c_ubyte * 5)()
    for number in types:
        bits[number >> 3] |= 1 << (number & 7)
    return EventMask(ALL_DEVICES, len(bits), bits)


def describe(phase, data):
    event = ctypes.cast(data, POINTER(SwipeEvent)).contents
    fields = [phase, event.fingers, event.time, round(event.root_x), round(event.root_y)]
    if phase == 'update':
        fields += [f'{event.raw_dx:.3f}', f'{event.raw_dy:.3f}']
    return ' '.join(map(str, fields))


def main():
    x11, xi = load()
    display = x11.XOpenDisplay(None)
    if not display:
        sys.exit('cannot open the display')

    errors = []

    @ErrorHandler
    def on_error(_display, event):
        errors.append(event.contents.error_code)
        return 0
    x11.XSetErrorHandler(on_error)

    opcode, first_event, first_error = c_int(), c_int(), c_int()
    major, minor = c_int(2), c_int(4)
    if not x11.XQueryExtension(display, b'XInputExtension', byref(opcode), byref(first_event),
                               byref(first_error)) \
            or xi.XIQueryVersion(display, byref(major), byref(minor)) != 0 \
            or (major.value, minor.value) < (2, 4):
        sys.exit('this X server has no touchpad gestures (XInput 2.4)')

    root = x11.XDefaultRootWindow(display)
    # Swipes always use three fingers or more, so taking them from apps costs little.
    # The touchpad itself is grabbed, not only the shared pointer: the shell holds that one while
    # its overview or Lumen is open, and swipes would not arrive then.
    # Pinches are left alone: a grab would also take the two-finger pinch apps use to zoom.
    modifiers = GrabModifiers(ANY_MODIFIER, 0)
    xi.XIGrabSwipeGestureBegin(display, ALL_DEVICES, root, GRAB_ASYNC, GRAB_ASYNC, 0,
                               byref(event_mask(PHASES)), 1, byref(modifiers))
    x11.XSync(display, 0)
    if errors or modifiers.status:
        sys.exit('another program already handles touchpad gestures')
    print('ready', flush=True)

    connection = x11.XConnectionNumber(display)
    event = Event()
    while True:
        while x11.XPending(display):
            x11.XNextEvent(display, byref(event))
            cookie = event.cookie
            if event.type != GENERIC_EVENT or cookie.extension != opcode.value:
                continue
            if x11.XGetEventData(display, byref(cookie)):
                phase = PHASES.get(cookie.evtype)
                if phase == 'begin':
                    # The swipe holds the pointer, and the shell needs it to open its overview
                    # or Lumen. The rest of the swipe still arrives after letting go.
                    device = ctypes.cast(cookie.data, POINTER(SwipeEvent)).contents.deviceid
                    xi.XIUngrabDevice(display, device, 0)
                    x11.XSync(display, 0)
                if phase:
                    print(describe(phase, cookie.data), flush=True)
                x11.XFreeEventData(display, byref(cookie))
        readable, _, _ = select.select([connection, 0], [], [])
        if 0 in readable and not os.read(0, 1024):
            return


if __name__ == '__main__':
    try:
        main()
    except (BrokenPipeError, KeyboardInterrupt):
        os._exit(0)
