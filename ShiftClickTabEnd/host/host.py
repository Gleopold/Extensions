"""Native messaging host for Shift-Click Tab to End.

Tells the extension when the left mouse button goes down while Shift is held
and Brave/Chrome is the foreground window ({"press": true, "ctrl": bool}), and when that
button is released again ({"release": true}). It only polls key states with
GetAsyncKeyState (no input hooks), so it cannot add input lag anywhere.
Exits when the browser closes the connection.
"""
import ctypes
import json
import os
import struct
import sys
import threading
import time
from ctypes import wintypes

user32 = ctypes.WinDLL('user32', use_last_error=True)
kernel32 = ctypes.WinDLL('kernel32', use_last_error=True)
user32.GetAsyncKeyState.restype = ctypes.c_short
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
kernel32.OpenProcess.restype = wintypes.HANDLE
kernel32.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)]
kernel32.CloseHandle.argtypes = [wintypes.HANDLE]

VK_SHIFT, VK_CONTROL, VK_MENU, VK_LBUTTON, VK_RBUTTON = 0x10, 0x11, 0x12, 0x01, 0x02
SM_SWAPBUTTON = 23
BROWSERS = {'brave.exe', 'chrome.exe'}
POLL_SECONDS = 0.01


def down(vk):
    return bool(user32.GetAsyncKeyState(vk) & 0x8000)


def foreground_exe():
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), ctypes.byref(pid))
    handle = kernel32.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        return ''
    try:
        size = wintypes.DWORD(1024)
        buf = ctypes.create_unicode_buffer(size.value)
        if not kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
            return ''
        return os.path.basename(buf.value).lower()
    finally:
        kernel32.CloseHandle(handle)


def send(obj):
    data = json.dumps(obj).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('<I', len(data)) + data)
    sys.stdout.buffer.flush()


def watch_stdin():
    # The browser closes stdin when the extension disconnects or quits.
    while sys.stdin.buffer.read(4096):
        pass
    os._exit(0)


def main():
    threading.Thread(target=watch_stdin, daemon=True).start()
    send({'ready': True})
    was_down = False
    reported = False
    while True:
        button = VK_RBUTTON if user32.GetSystemMetrics(SM_SWAPBUTTON) else VK_LBUTTON
        now_down = down(button)
        if now_down and not was_down:
            if down(VK_SHIFT) and not down(VK_MENU) and foreground_exe() in BROWSERS:
                send({'press': True, 'ctrl': down(VK_CONTROL)})
                reported = True
        elif was_down and not now_down and reported:
            send({'release': True})
            reported = False
        was_down = now_down
        time.sleep(POLL_SECONDS)


if __name__ == '__main__':
    main()
