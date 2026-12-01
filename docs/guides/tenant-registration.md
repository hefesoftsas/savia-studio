# Tenant email registration

Email/password registration is off by default and independent of **Create new users through federated sign-in**. With either option off, an administrator must precreate users for that method. Completed accounts keep their access when registration is later disabled; pending first sign-ins are rejected.

Open **Settings → Service credentials → User registration** for the selected tenant, or use `/#/service-credentials?tenantId=4&tab=registration`. Configure account email delivery in the tenant's **Email** tab first. Registration is unavailable for inactive tenants, SSO-only tenants, or deployments with missing email, CAPTCHA, or abuse-limiter configuration.

Changing the interface language while editing keeps unsaved registration
settings for the selected tenant. Studio's save confirmation and standard
error messages follow the current language.

## Cloudflare Turnstile

Cloudflare deployments inherit the existing Turnstile deployment keys. Administrators can instead select tenant credentials and save a real site key and secret key. Save credentials while registration is off, then enable registration when readiness is confirmed. Register the tenant hostname with the Cloudflare widget. Local bypass flags and Cloudflare test keys cannot enable registration.

Secrets are encrypted on the auth backend, bound to the tenant and a dedicated encryption purpose. The UI shows only whether a secret exists. An empty secret preserves the saved value; the explicit removal control clears it. Changing CAPTCHA credentials invalidates unsent challenges while preserving accounts that already passed the registration checks.

Selecting **Remove saved secret** queues the removal until you save the form.
Entering a replacement secret cancels the queued removal and saves the new
secret when you submit.

The backend validates Turnstile through Siteverify and checks the request hostname, `tenant_signup` action and tenant identifier. Tokens are single-use and expire after five minutes. See [Cloudflare validation documentation](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/).

## Docker ALTCHA

Docker uses the bundled open-source ALTCHA widget, a server-managed secret and the native abuse limiter. No Cloudflare account or external CAPTCHA service is needed. The same settings tab shows ALTCHA readiness and controls registration; the server secret is never returned to the browser. Keep the existing `captchaSecret` stable across restarts. See [self-hosted Docker](self-hosted-docker.md) for deployment configuration.

Challenges expire after five minutes and are bound to the trusted tenant hostname, tenant ID and registration purpose. Public-form challenges cannot authorize signup. Proof/request state expires after one hour and is cleaned in bounded batches. Identical retries after an uncertain service response reuse the durable accepted proof instead of consuming a single-use challenge again.

## Account lifecycle

Visitors open `/register` on their tenant hostname, enter their name, email and a password of 12–128 characters, confirm it and complete CAPTCHA. The canonical Savia hostname does not allow registration. Caller-supplied tenant, role, verification and redirect values are rejected.

The registration form asks for a name if the field contains only spaces.
Correcting the name keeps the verification already completed.

If CAPTCHA fails to load or complete, or the verification expires,
**Retry verification** reloads the challenge and keeps the details already
entered.
Changing the language reloads the challenge and keeps the entered details.
Complete the new challenge before starting a new submission.

The registration page waits up to 15 seconds to load registration settings or
receive and validate a submission response. After a temporary load failure,
visitors can choose **Retry**. If a submission times out or the response lacks
a valid confirmation, the visitor can retry with the same details, verification
proof and request ID. If that retry is rate limited, the page keeps the original
request and enables retry after the server deadline or after 15 seconds if the
server does not specify a deadline. The wait message disappears when the
deadline passes. If the previous result is still unknown, the page prompts
the visitor to retry with the same details.

If another signup for the address is still creating its unverified account,
the page offers the same retry. The current request keeps its verification
proof while the earlier signup finishes or releases the temporary account.

A signup interrupted while saving the account can resume with the same request
after its 90-second processing lease expires. Savia reuses the matching
profile and password credentials. If email delivery was interrupted, a retry
can send another verification message. If the verification link already worked,
the matching account can recover at password sign-in after the lease expires,
even after cleanup processes the expired signup attempt.

A successful submission displays the same email confirmation for new and existing addresses. New accounts start unverified with the authentication role `user`, no session and no tenant membership. Existing accounts are neither modified nor given a new membership. The native email verification link lasts 15 minutes; verification alone does not create a session.

On the first verified password sign-in, Savia rechecks the current registration revision, tenant activity and SSO policy, then atomically creates a **Viewer** membership under the tenant's active-user quota. A quota or service failure issues no session and leaves the pending account recoverable. Existing MFA requirements still apply. Finalization is idempotent and clients cannot select additional permissions.

Unverified pending password accounts expire after 24 hours. Bounded cleanup removes only unchanged, unverified accounts owned by the registration attempt. Completed accounts and administrative edits are preserved. Verified pending accounts retain their ownership guard and can complete a later first login under the unchanged current policy. Administratively changed pending users require administrator assistance; cleanup cannot implicitly grant access. Disabling registration prevents pending finalization even after email verification.

Personal Microsoft accounts use a separate browser-bound email-ownership proof when Microsoft does not attest a verified address. That flow requires the tenant's personal-account option and, for new users, the federated-registration option. It cannot authorize password creation or password recovery. See [social sign-in](social-sign-in.md).

The public registration page is served without caching or referrer leakage and excluded from the private offline navigation fallback. Public deployment recovery never initializes the administrative service worker.

The administration activation switch depends on email delivery, CAPTCHA readiness and the tenant password policy. `registrationReady` describes whether registration is currently available to visitors; it is false while registration is disabled and must not prevent administrators from enabling it.

If settings cannot load, the panel distinguishes an expired session, missing tenant-administrator access and an unavailable registration service. Missing CAPTCHA credentials do not prevent loading settings; they appear as a readiness prerequisite.
