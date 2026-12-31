import { arrBufToBase64UrlSafe } from '#utils/helpers.ts';
import { fetchPost } from '#api/fetch.ts';
import type {
    WebauthnAdditionalData,
    WebauthnAuthFinishRequest,
    WebauthnAuthStartRequest,
    WebauthnAuthStartResponse,
} from '#mfa/webauthn/types.ts';
import { base64UrlSafeToArrBuf } from './utils';
import type { MfaPurpose } from '#api/types/mfa.js';

export interface WebauthnAuthResult {
    error?: string;
    data?: WebauthnAdditionalData;
}

interface PromptControls {
    signal: AbortSignal;
    setRetry?: (retry?: () => void, cancel?: () => void) => void;
}

// A login code is consumed by webauthn_start. Only re-open the browser prompt
// for an unsubmitted challenge, without extending its original deadline.
function requestPasskey(
    options: CredentialRequestOptions,
    expiresAt: number,
    controls: PromptControls,
): Promise<Credential | null> {
    return new Promise((resolve, reject) => {
        let current: AbortController | undefined;
        let retryTimer: ReturnType<typeof setTimeout>;
        let settled = false;
        const deadline = setTimeout(cancel, Math.max(0, expiresAt - Date.now()));

        function cleanup() {
            settled = true;
            clearTimeout(deadline);
            clearTimeout(retryTimer);
            controls.signal.removeEventListener('abort', cancel);
            controls.setRetry?.();
            current?.abort();
        }

        function cancel() {
            cleanup();
            reject(new DOMException('Passkey request ended', 'AbortError'));
        }

        async function prompt() {
            if (settled) return;
            if (Date.now() >= expiresAt || controls.signal.aborted) return cancel();

            const previous = current;
            const controller = new AbortController();
            current = controller;
            controls.setRetry?.();
            clearTimeout(retryTimer);
            if (previous) {
                previous.abort();
                // The extension closes its popout asynchronously. An immediate replacement
                // can be closed by the preceding request's cleanup.
                await new Promise(resolve => setTimeout(resolve, 650));
                if (controller !== current || settled) return;
            }
            const remaining = expiresAt - Date.now();
            if (remaining <= 0) return cancel();
            if (controls.setRetry) {
                retryTimer = setTimeout(() => controls.setRetry?.(prompt, cancel), 2000);
            }

            try {
                const credential = await navigator.credentials.get({
                    ...options,
                    publicKey: { ...options.publicKey!, timeout: remaining },
                    signal: controller.signal,
                });
                if (controller !== current || settled) return;
                if (Date.now() >= expiresAt) return cancel();
                cleanup();
                resolve(credential);
            } catch (error) {
                if (controller !== current || settled) return;
                if (controls.setRetry && Date.now() < expiresAt) {
                    // A dismissed extension window need not invalidate a login challenge.
                    clearTimeout(retryTimer);
                    current = undefined;
                    controls.setRetry(prompt, cancel);
                    return;
                }
                cleanup();
                reject(error);
            }
        }

        controls.signal.addEventListener('abort', cancel, { once: true });
        void prompt();
    });
}

export async function webauthnAuth(
    purpose: MfaPurpose,
    errorI18nInvalidKey: string,
    errorI18nTimeout: string,
    resetUserId?: string,
    controls: PromptControls = { signal: new AbortController().signal },
): Promise<WebauthnAuthResult> {
    let startUri = '/auth/v1/users/webauthn_start';
    if (purpose === 'PasswordReset') {
        if (!resetUserId) {
            return { error: 'Missing user context for password reset' };
        }
        startUri = `/auth/v1/users/${encodeURIComponent(resetUserId)}/webauthn/auth/start`;
    }

    let payloadStart: WebauthnAuthStartRequest = {
        purpose,
    };
    let res = await fetchPost<WebauthnAuthStartResponse>(startUri, payloadStart);
    if (res.error) {
        console.error(res.error);
        return {
            error: res.error.message || 'Error starting the Authentication',
        };
    }
    if (!res.body) {
        let error = 'Did not receive a valid webauthn body';
        console.error(error);
        return { error };
    }

    let resp = res.body;
    // We need to apply a small hack to make TS happy.
    // The browser expects ArrayBuffers in some places, but the backend sends them as base64 encoded data,
    // which we will decode properly in the following lines.
    let challenge = resp.rcr as unknown as CredentialRequestOptions;
    if (!challenge.publicKey) {
        let error = 'no publicKey in challenge from the backend';
        console.error(error);
        return {
            error,
        };
    }

    // convert base64 into ArrayBuffers
    challenge.publicKey.challenge = base64UrlSafeToArrBuf(challenge.publicKey.challenge);
    if (challenge.publicKey.allowCredentials) {
        for (let cred of challenge.publicKey.allowCredentials) {
            cred.id = base64UrlSafeToArrBuf(cred.id);
        }
    }

    // prompt for the passkey and get its public key
    const exp = (resp.exp - 1) * 1000;
    const expTime = new Date().getTime() + exp;
    let credential: Credential;
    try {
        const cred = await requestPasskey(challenge, expTime, controls);
        if (cred) {
            credential = cred;
        } else {
            return {
                error: errorI18nInvalidKey,
            };
        }
    } catch (e) {
        const timeout = new Date().getTime() >= expTime;
        return {
            error: timeout ? errorI18nTimeout : errorI18nInvalidKey,
        };
    }

    // The backend expects base64 url safe strings instead of array buffers.
    // The values we need to modify are not publicly exported in the TS type though, but they exist.
    let payloadFinish: WebauthnAuthFinishRequest = {
        code: resp.code,
        data: {
            id: credential.id,
            // @ts-ignore the `response.rawId` actually exists
            rawId: arrBufToBase64UrlSafe(credential.rawId),
            response: {
                // @ts-ignore the `response.authenticatorData` actually exists
                authenticatorData: arrBufToBase64UrlSafe(credential.response.authenticatorData),
                // @ts-ignore the `response.clientDataJSON` actually exists
                clientDataJSON: arrBufToBase64UrlSafe(credential.response.clientDataJSON),
                // @ts-ignore the `response.signature` actually exists
                signature: arrBufToBase64UrlSafe(credential.response.signature),
                // @ts-ignore the `response.userHandle` actually exists
                userHandle: credential.response.userHandle
                    ? // @ts-ignore the `response.userHandle` actually exists
                      arrBufToBase64UrlSafe(credential.response.userHandle)
                    : undefined,
            },
            // @ts-ignore the `response.getClientExtensionResults()` actually exists
            extensions: credential.getClientExtensionResults(),
            type: credential.type,
        },
    };

    // finish the ceremony
    let resFinish = await fetchPost<WebauthnAdditionalData>(
        `/auth/v1/users/webauthn_finish`,
        payloadFinish,
    );
    // 202 -> normal success
    // 205 -> Webauthn success during login, but needs user values updates
    // 206 -> Webauthn success during login, but needs additional ToS update accept
    // 404 -> Usually only happens for direct Resident Key logins when the key is unknown
    if (resFinish.status === 202 || resFinish.status === 206) {
        return {
            data: resFinish.body,
        };
    } else if (resFinish.status === 205) {
        return {};
    } else if (resFinish.status === 404) {
        return {
            error: errorI18nInvalidKey,
        };
    } else {
        console.error(resFinish);
        return {
            error: resFinish.error?.message || 'Authentication Error',
        };
    }
}
