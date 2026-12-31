<script lang="ts">
    import Button from '#lib/button/Button.svelte';
    import Loading from '#lib/Loading.svelte';
    import { webauthnAuth, type WebauthnAuthResult } from '#mfa/webauthn/authentication.ts';
    import { useI18n } from '#state/i18n.svelte.js';
    import type { WebauthnAdditionalData } from '#mfa/webauthn/types.ts';
    import { onMount } from 'svelte';
    import type { MfaPurpose } from '#api/types/mfa.ts';

    let {
        purpose,
        resetUserId,
        onError,
        onSuccess,
    }: {
        purpose: MfaPurpose;
        resetUserId?: string;
        onError: (error: string) => void;
        onSuccess: (res?: WebauthnAdditionalData) => void;
    } = $props();

    let t = useI18n();

    let webauthnRes: undefined | WebauthnAuthResult = $state();

    let retry = $state<(() => void) | undefined>();

    let cancel = $state<(() => void) | undefined>();

    onMount(() => {
        const controller = new AbortController();
        const { signal } = controller;
        const login = typeof purpose === 'object' && 'Login' in purpose;
        let frame = 0;
        let started = false;
        let errorTimer: ReturnType<typeof setTimeout>;

        async function start() {
            if (signal.aborted || started) return;
            started = true;
            const result = await webauthnAuth(
                purpose,
                t.authorize.invalidKeyUsed,
                t.authorize.requestExpired,
                resetUserId,
                {
                    signal,
                    setRetry: login
                        ? (open, stop) => {
                              retry = open;
                              cancel = stop;
                          }
                        : undefined,
                },
            );
            if (signal.aborted) return;
            webauthnRes = result;
            if (result.error) {
                errorTimer = setTimeout(() => onError(result.error!), 3000);
            } else {
                onSuccess(result.data);
            }
        }

        // Give the returning tab a paint opportunity before opening the prompt.
        function ready() {
            return document.visibilityState === 'visible' && document.hasFocus();
        }
        function schedule() {
            if (started || !ready()) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                frame = requestAnimationFrame(() => {
                    if (ready()) void start();
                });
            });
        }
        if (login) {
            window.addEventListener('focus', schedule, { signal });
            document.addEventListener('visibilitychange', schedule, { signal });
            schedule();
        } else {
            void start();
        }

        return () => {
            cancelAnimationFrame(frame);
            clearTimeout(errorTimer);
            controller.abort();
        };
    });
</script>

{#if purpose}
    <div class="wrapperOuter">
        <div class="wrapperInner">
            <div class="content">
                <div class="contentRow">
                    <div class="contentHeader">
                        {t.authorize.expectingPasskey}
                    </div>
                </div>

                <div class="contentRow">
                    <!-- <div class="contentHeader muted">-->
                    <!--     {t.authorize.requestExpires}-->
                    <!--     :-->
                    <!-- </div>-->
                    <div>
                        <!-- TODO
                        We can't show an expiry visualization based on JS because an open PIN / key
                        request window will block the JS event loop -> Find a way to show the timeout
                        with CSS only before it gets blocked.
                        Stick with just loading until then.
                        -->
                        {#if !webauthnRes}
                            <Loading />
                            {#if retry}
                                <div class="actions">
                                    <Button onclick={retry}>{t.authorize.usePasskey}</Button>
                                    <Button level={2} onclick={cancel}>{t.common.cancel}</Button>
                                </div>
                            {/if}
                        {/if}
                        <!-- <progress value={progress} max={exp}></progress>-->
                    </div>
                </div>

                <div class="contentRow">
                    {#if webauthnRes}
                        {#if webauthnRes.error}
                            <div class="err">
                                {webauthnRes.error}
                            </div>
                        {:else}
                            <div class="good">
                                {t.authorize.mfaAck}
                            </div>
                            <!--
                                A native App `redirect_uri` with a custom scheme (RFC 8252), like
                                `myapp://callback`, is applied by the parent via
                                `window.location.replace(loc)`. Right after the Passkey ceremony,
                                the browser has no user activation left, and it silently blocks
                                navigation to external protocols without one. The redirect is not
                                detectable from JS, so render a fallback link only for non-http
                                locations: a click provides a fresh user activation and the App
                                receives the authorization code.
                            -->
                            {#if webauthnRes.data && 'loc' in webauthnRes.data}
                                {@const loc = String(webauthnRes.data.loc)}
                                {#if !loc.startsWith('http://') && !loc.startsWith('https://')}
                                    <a class="openApp" href={loc}>{t.authorize.mfaOpenApp}</a>
                                {/if}
                            {/if}
                        {/if}
                    {/if}
                </div>
            </div>
        </div>
    </div>
{/if}

<style>
    .content {
        padding: 1rem;
        border: 1px solid hsl(var(--bg-high));
        border-radius: var(--border-radius);
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        color: hsl(var(--text-high));
        text-align: center;
        z-index: 99;
        background: hsla(var(--bg) / 0.9);
    }

    .actions {
        display: flex;
        gap: 0.5rem;
        margin-top: 0.75rem;
    }

    .contentRow {
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        margin: 0.25em;
    }

    .contentHeader {
        margin-bottom: 0.2em;
        font-weight: bold;
    }

    .err,
    .good {
        font-weight: bold;
    }

    .good {
        color: hsl(var(--action));
    }

    .openApp {
        margin-top: 0.75em;
        font-weight: bold;
    }

    /*.muted {*/
    /*    color: hsla(var(--text) / .8)*/
    /*}*/

    /*progress {*/
    /*    accent-color: hsl(var(--accent));*/
    /*}*/

    .wrapperOuter {
        position: absolute;
        top: 0;
        left: 0;
    }

    .wrapperInner {
        width: 100vw;
        height: 100vh;
        position: relative;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        background: rgba(0, 0, 0, 0.85);
        z-index: 20;
    }
</style>
