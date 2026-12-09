import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
const editorOrigin = 'https://rates.scapegoat3plwarehouserates.com';
window.scapegoatNative = Object.freeze({
  isNative: Capacitor.isNativePlatform(),
  async openEditor(url) {
    const parsed = new URL(url);
    if (parsed.origin !== editorOrigin || !parsed.searchParams.get('quote_id') ||
        !parsed.hash.startsWith('#access_token=')) throw new Error('Invalid rate editor authorization');
    await Browser.open({ url: parsed.href });
  }
});