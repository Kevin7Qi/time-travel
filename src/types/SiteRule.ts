/** a rule that automatically enables the fake date/time zone on matching pages */
export type SiteRule = {
    id: string;
    /** URL prefix to match, e.g. "https://example.com/app".
     * '' makes this the default rule, which matches any http(s)/file page without a more specific rule. */
    urlPrefix: string;
    /** IANA time zone ID, or '' for the browser default time zone */
    timezone: string;
    /** fake date in any format `Date` parses (interpreted as local time, like the popup input),
     * or '' to use the real current time (i.e. only the time zone is faked) */
    fakeDate: string;
    /** freeze the clock at the fake date instead of letting it tick */
    stopClock: boolean;
    enabled: boolean;
};
