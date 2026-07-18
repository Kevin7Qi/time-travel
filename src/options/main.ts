import { mount } from 'svelte';
import { overwriteGetLocale } from '../paraglide/runtime';
import '../popup/main.css';
import { getUILanguage } from '../util/browser';
import { getTranslationLocale } from '../util/i18n';
import Options from './Options.svelte';

const locale = getTranslationLocale(getUILanguage());
overwriteGetLocale(() => locale);
document.documentElement.lang = locale;

export default mount(Options, {
    // biome-ignore lint/style/noNonNullAssertion: element always exists
    target: document.getElementById('options')!,
});
