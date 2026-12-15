import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  copyTextToClipboard,
  copyToClipboard,
  legacyCopyText,
  canUseAsyncClipboard,
} from '../../src/helpers/clipboard.js';

const i18n = (key) =>
  ({
    clipboard_copying: 'Copying',
    clipboard_success: 'Copied!',
    clipboard_error: 'Failed!',
  })[key] || key;

const originalExecCommand = document.execCommand;
const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const originalSecureContextDescriptor = Object.getOwnPropertyDescriptor(
  window,
  'isSecureContext'
);

function setClipboard(value) {
  Object.defineProperty(navigator, 'clipboard', {
    value,
    configurable: true,
    writable: true,
  });
}

function setSecureContext(value) {
  Object.defineProperty(window, 'isSecureContext', {
    value,
    configurable: true,
    writable: true,
  });
}

function makeButton(label = 'Copy') {
  const button = document.createElement('button');
  button.textContent = label;
  document.body.appendChild(button);
  return button;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalExecCommand === undefined) {
    delete document.execCommand;
  } else {
    document.execCommand = originalExecCommand;
  }
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor);
  } else {
    delete navigator.clipboard;
  }
  if (originalSecureContextDescriptor) {
    Object.defineProperty(window, 'isSecureContext', originalSecureContextDescriptor);
  } else {
    delete window.isSecureContext;
  }
  document.body.innerHTML = '';
});

describe('clipboard copy over insecure HTTP', () => {
  it('falls back to the legacy textarea copy when navigator.clipboard is undefined', async () => {
    setSecureContext(false);
    setClipboard(undefined);
    expect(canUseAsyncClipboard()).toBe(false);

    let copiedValue = null;
    const execCommand = vi.fn((command) => {
      if (command === 'copy') {
        const active = document.activeElement;
        copiedValue = active && 'value' in active ? active.value : null;
        return true;
      }
      return false;
    });
    document.execCommand = execCommand;

    const button = makeButton();
    const result = await copyTextToClipboard(
      { currentTarget: button, target: button },
      'lnbc1testinvoice',
      i18n
    );

    expect(result).toBe(true);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(copiedValue).toBe('lnbc1testinvoice');
    expect(button.textContent).toBe('Copied!');
    expect(button.classList.contains('clipboard-success')).toBe(true);
    expect(button.classList.contains('clipboard-copying')).toBe(false);
    expect(document.querySelector('textarea')).toBeNull();

    vi.advanceTimersByTime(1000);
    expect(button.textContent).toBe('Copy');
    expect(button.classList.contains('clipboard-success')).toBe(false);
  });

  it('shows Failed! when both clipboard paths fail', async () => {
    setSecureContext(false);
    setClipboard(undefined);
    document.execCommand = vi.fn(() => false);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const button = makeButton();
    const result = await copyTextToClipboard({ target: button }, 'lnbc1fail', i18n);

    expect(result).toBe(false);
    expect(button.textContent).toBe('Failed!');
    expect(button.classList.contains('clipboard-error')).toBe(true);

    vi.advanceTimersByTime(1000);
    expect(button.textContent).toBe('Copy');
    expect(button.classList.contains('clipboard-error')).toBe(false);
  });

  it('uses navigator.clipboard.writeText when available in a secure context', async () => {
    setSecureContext(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const execCommand = vi.fn(() => true);
    document.execCommand = execCommand;

    const button = makeButton();
    const result = await copyTextToClipboard({ target: button }, 'lnbc1secure', i18n);

    expect(result).toBe(true);
    expect(writeText).toHaveBeenCalledWith('lnbc1secure');
    expect(execCommand).not.toHaveBeenCalled();
    expect(button.textContent).toBe('Copied!');
  });

  it('falls back to legacy copy when navigator.clipboard.writeText rejects', async () => {
    setSecureContext(true);
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    setClipboard({ writeText });
    document.execCommand = vi.fn(() => true);
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const result = await copyToClipboard('lnbc1fallback');

    expect(result).toBe(true);
    expect(writeText).toHaveBeenCalledWith('lnbc1fallback');
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });

  it('does not call execCommand when navigator.clipboard is undefined', async () => {
    setSecureContext(false);
    setClipboard(undefined);
    document.execCommand = vi.fn(() => true);

    expect(legacyCopyText('lnbc1legacy')).toBe(true);
    expect(document.execCommand).toHaveBeenCalledWith('copy');
  });
});
