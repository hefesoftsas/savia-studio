use super::{INVALID, ISSUER};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::signature::{RsaPublicKeyComponents, RSA_PKCS1_2048_8192_SHA256};
use serde::Deserialize;

#[derive(Deserialize)]
pub(super) struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct Jwk {
    kty: String,
    kid: Option<String>,
    alg: Option<String>,
    #[serde(rename = "use")]
    usage: Option<String>,
    key_ops: Option<Vec<String>>,
    n: Option<String>,
    e: Option<String>,
}

#[derive(Deserialize)]
struct Header {
    alg: String,
    kid: String,
    crit: Option<Vec<String>>,
    b64: Option<bool>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Audience {
    One(String),
    Many(Vec<String>),
}

#[derive(Deserialize)]
struct Claims {
    iss: String,
    aud: Audience,
    azp: Option<String>,
    exp: u64,
    iat: u64,
    nbf: Option<u64>,
    sub: String,
    nonce: Option<String>,
    email: Option<String>,
    email_verified: Option<bool>,
}

pub(super) struct Identity {
    pub subject: String,
    pub email: Option<String>,
}

pub(super) fn verify(
    token: &str,
    keys: &Jwks,
    client: &str,
    nonce: Option<&str>,
    now: u64,
) -> Result<Identity, &'static str> {
    if token.len() > 32_768 {
        return Err(INVALID);
    }
    let mut parts = token.split('.');
    let header = parts.next().ok_or(INVALID)?;
    let _payload = parts.next().ok_or(INVALID)?;
    let signature = parts.next().ok_or(INVALID)?;
    if parts.next().is_some() || header.len() > 4096 {
        return Err(INVALID);
    }
    let decode = |value: &str| URL_SAFE_NO_PAD.decode(value).map_err(|_| INVALID);
    let header: Header = serde_json::from_slice(&decode(header)?).map_err(|_| INVALID)?;
    if header.alg != "RS256"
        || header.kid.is_empty()
        || header.kid.len() > 256
        || header.crit.as_ref().is_some_and(|v| !v.is_empty())
        || header.b64 == Some(false)
    {
        return Err(INVALID);
    }
    let mut matching = keys
        .keys
        .iter()
        .filter(|key| key.kid.as_deref() == Some(&header.kid));
    let key = matching.next().ok_or(INVALID)?;
    if matching.next().is_some()
        || key.kty != "RSA"
        || key.alg.as_deref().is_some_and(|a| a != "RS256")
        || key.usage.as_deref().is_some_and(|u| u != "sig")
        || key
            .key_ops
            .as_ref()
            .is_some_and(|ops| !ops.iter().any(|op| op == "verify"))
    {
        return Err(INVALID);
    }
    let n = decode(key.n.as_deref().ok_or(INVALID)?)?;
    let e = decode(key.e.as_deref().ok_or(INVALID)?)?;
    if !(256..=1024).contains(&n.len()) || e.is_empty() || e.len() > 8 {
        return Err(INVALID);
    }
    let sig = decode(signature)?;
    let signing_input = token.rsplit_once('.').ok_or(INVALID)?.0;
    RsaPublicKeyComponents { n: &n, e: &e }
        .verify(&RSA_PKCS1_2048_8192_SHA256, signing_input.as_bytes(), &sig)
        .map_err(|_| INVALID)?;
    let payload = token.split('.').nth(1).ok_or(INVALID)?;
    let claims: Claims = serde_json::from_slice(&decode(payload)?).map_err(|_| INVALID)?;
    validate_claims(claims, client, nonce, now)
}

fn validate_claims(
    claims: Claims,
    client: &str,
    nonce: Option<&str>,
    now: u64,
) -> Result<Identity, &'static str> {
    let audience_ok = match &claims.aud {
        Audience::One(a) => a == client,
        Audience::Many(a) => {
            !a.is_empty()
                && a.iter().any(|v| v == client)
                && (a.len() == 1 || claims.azp.as_deref() == Some(client))
        }
    };
    if claims.iss != ISSUER
        || !audience_ok
        || claims.azp.as_deref().is_some_and(|azp| azp != client)
        || claims.exp <= now
        || claims.iat > now.saturating_add(5)
        || claims.iat >= claims.exp
        || claims.nbf.is_some_and(|nbf| nbf > now)
        || claims.sub.is_empty()
        || claims.sub.len() > 512
        || claims.sub.chars().any(char::is_control)
        || nonce.is_some_and(|n| claims.nonce.as_deref() != Some(n))
    {
        return Err(INVALID);
    }
    let email = claims.email.filter(|email| {
        claims.email_verified == Some(true)
            && email.len() <= 254
            && email.is_ascii()
            && !email
                .bytes()
                .any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
            && email.split_once('@').is_some_and(|(local, domain)| {
                !local.is_empty() && !domain.is_empty() && !domain.contains('@')
            })
    });
    Ok(Identity {
        subject: claims.sub,
        email,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    // Synthetic public key and signed test token. No production credentials.
    const N: &str = "wXGoss9s5F7PzQjkFEKjK-I6krbfvIULwPTb43UOxA3gJU4562VzWKIb9ynGoz5pOrcoeckmDCfLWENJvxQKKsHl05GUsMvDm11uA8XkIkPyPfvJyjLdC0d0GUVHrDb7soNznkOzsLGLh8A5Wqw3JTXsL09THe_5RFt5n9U0P_gZftFCU1kSfTJeBBA04kRjZ39vz2sH-LUzbKu2kwW-Cwo-ugufflc7NsCHa57_p81wI9Y9jBlUoZA7qsIdqhzbeHrQEnv50NP09qUc5TZdcJ7ObRjHskcKthmYLisGSDO4v60RWH9_kqIsM04olKnHZYtG9n8aerkami0v6A_Y-w";
    const TOKEN: &str = "eyJhbGciOiJSUzI1NiIsImtpZCI6InRlc3Qta2V5In0.eyJpc3MiOiJodHRwczovL2F1dGgub3BlbmFpLmNvbSIsImF1ZCI6Im9haWFwcF90ZXN0IiwiZXhwIjoyMDAwLCJpYXQiOjkwMCwic3ViIjoic3ViamVjdCIsIm5vbmNlIjoibm9uY2UiLCJlbWFpbCI6InRlc3RAZXhhbXBsZS5jb20iLCJlbWFpbF92ZXJpZmllZCI6dHJ1ZX0.rqhphHOUpdbGFljscqP-O-qx4SX9TxHoDestbaTUtDgiSIMtiKtbNLFiT3cQxAEi2uLex2ZBUSfizHhesme31DCR_E8H_H_9ZkHW56iojnqffXb0UTvP321Rw25LlCYJTydDcU-vu-USzKjm-Qhj2XasX79aPvTctBnRzbwylSP7w_sX1TtKBp9ixXQDpTp5iafuaPNfqsEnY2MxKLLeqcvg0vCcC2bQM12jTCQUfTEUifs8m4VEnLaGtEYtyTPtm7i0hnLAo-2RsciphKbzMrj24IzzTJlFzHOv1b-qFcYaeRPu3sJO3lPc3jfYlEVqH-FqgczsF4RFIFMjTwna4g";

    fn keys() -> Jwks {
        serde_json::from_value(serde_json::json!({"keys": [{
            "kty": "RSA", "kid": "test-key", "alg": "RS256", "use": "sig",
            "n": N, "e": "AQAB"
        }]}))
        .unwrap()
    }

    #[test]
    fn verifies_signature_and_binding() {
        let identity = verify(TOKEN, &keys(), "oaiapp_test", Some("nonce"), 1000).unwrap();
        assert_eq!(identity.subject, "subject");
        assert_eq!(identity.email.as_deref(), Some("test@example.com"));
        assert!(verify(TOKEN, &keys(), "oaiapp_other", Some("nonce"), 1000).is_err());
        assert!(verify(TOKEN, &keys(), "oaiapp_test", Some("other"), 1000).is_err());
        assert!(verify(TOKEN, &keys(), "oaiapp_test", Some("nonce"), 2000).is_err());
        assert!(verify(TOKEN, &keys(), "oaiapp_test", None, 1000).is_ok());
        let mut invalid = TOKEN.as_bytes().to_vec();
        let index = invalid.iter().rposition(|b| *b == b'.').unwrap() + 1;
        invalid[index] = if invalid[index] == b'A' { b'B' } else { b'A' };
        assert!(verify(
            std::str::from_utf8(&invalid).unwrap(),
            &keys(),
            "oaiapp_test",
            None,
            1000
        )
        .is_err());
        let duplicate: Jwks = serde_json::from_value(serde_json::json!({"keys": [
            {"kty":"RSA","kid":"test-key","n":N,"e":"AQAB"},
            {"kty":"RSA","kid":"test-key","n":N,"e":"AQAB"}
        ]}))
        .unwrap();
        assert!(verify(TOKEN, &duplicate, "oaiapp_test", None, 1000).is_err());
    }

    #[test]
    fn validates_claims_and_sanitizes_email() {
        let claims = |changes: serde_json::Value| {
            let mut base = serde_json::json!({
                "iss":"https://auth.openai.com", "aud":"oaiapp_test",
                "exp":2000, "iat":900, "sub":"subject", "nonce":"nonce", "email":"test@example.com", "email_verified":true
            });
            for (key, value) in changes.as_object().unwrap() {
                base[key] = value.clone();
            }
            serde_json::from_value::<Claims>(base).unwrap()
        };
        for changes in [
            serde_json::json!({"iss":"https://evil.test"}),
            serde_json::json!({"aud":["oaiapp_test","other"]}),
            serde_json::json!({"azp":"other"}),
            serde_json::json!({"nbf":1001}),
            serde_json::json!({"iat":1100}),
            serde_json::json!({"sub":""}),
            serde_json::json!({"nonce":"wrong"}),
        ] {
            assert!(validate_claims(claims(changes), "oaiapp_test", Some("nonce"), 1000).is_err());
        }
        let identity = validate_claims(
            claims(serde_json::json!({"email":"x\n@example.com"})),
            "oaiapp_test",
            Some("nonce"),
            1000,
        )
        .unwrap();
        assert!(identity.email.is_none());
    }
}
