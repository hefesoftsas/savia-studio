// Only public, fixed queries. No case data or credentials leave through these requests.
use reqwest::{redirect, Client};
use serde_json::{json, Value};
use std::time::Duration;

async fn get(client: &Client, url: &str) -> Option<String> {
    let mut response = client.get(url).send().await.ok()?.error_for_status().ok()?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if bytes.len() + chunk.len() > 2_500_000 {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).ok()
}

// macOS trusts intermediates cached by the system verifier. Keep TLS validation on.
#[cfg(target_os = "macos")]
fn statute_html(law: u32) -> Option<String> {
    use std::{
        io::Read,
        process::{Command, Stdio},
    };
    let mut process = Command::new("/usr/bin/curl")
        .args([
            "-q",
            "--proto",
            "=https",
            "--fail",
            "--silent",
            "--max-time",
            "5",
            "--max-filesize",
            "2500000",
        ])
        .arg(format!(
            "https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i={law}"
        ))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    let mut bytes = Vec::new();
    let result = process
        .stdout
        .take()?
        .take(2_500_001)
        .read_to_end(&mut bytes);
    if !process.wait().ok()?.success() || result.ok()? > 2_500_000 {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn plain(raw: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in raw.replace("<![CDATA[", "").replace("]]>", "").chars() {
        match c {
            '<' => tag = true,
            '>' => {
                tag = false;
                out.push(' ')
            }
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ")
        .replace("&aacute;", "á")
        .replace("&eacute;", "é")
        .replace("&iacute;", "í")
        .replace("&oacute;", "ó")
        .replace("&uacute;", "ú")
        .replace("&ntilde;", "ñ")
        .replace("&Iacute;", "Í")
        .replace("&Oacute;", "Ó")
        .replace("&amp;", "&")
        .replace("&#8211;", "–")
        .replace("&#8220;", "“")
        .replace("&#8221;", "”")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}
fn field<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    Some(
        body.split_once(&format!("<{key}>"))?
            .1
            .split_once(&format!("</{key}>"))?
            .0,
    )
}
fn court(rss: &str, word: &str) -> Vec<Value> {
    rss.split("<item>").skip(1).filter_map(|item|{
   let title=plain(field(item,"title")?);
   let link=field(item,"link")?.trim();
   let path=link.strip_prefix("https://cortesuprema.gov.co/")?;
   if path.is_empty()||path.len()>400||!path.bytes().all(|c|c.is_ascii_alphanumeric()||b"-_/".contains(&c)){return None}
   let text=plain(field(item,"content:encoded").or_else(||field(item,"description"))?);
   let lower=text.to_lowercase();
   if !lower.contains(word) || !["laboral","trabajador","empleador"].iter().any(|x|lower.contains(x)){return None}
   let date=plain(field(item,"pubDate")?);
   let pos=lower.find(word)?;
   let start=lower[..pos].chars().count().saturating_sub(250);
   Some(json!({"title":title.chars().take(200).collect::<String>(),"url":link,"date":date.chars().take(31).collect::<String>(),"excerpt":text.chars().skip(start).take(780).collect::<String>()}))
 }).take(3).collect()
}

pub(super) async fn research(topic: &str) -> Option<Value> {
    let (word, law, heading, title) = match topic {
        "despido" => (
            "despido",
            260676,
            "Debido proceso disciplinario laboral",
            "Ley 2466 de 2025 · art. 7",
        ),
        "acoso" => (
            "acoso",
            18843,
            "Definición y modalidades de acoso laboral",
            "Ley 1010 de 2006 · art. 2",
        ),
        "jornada" => (
            "jornada",
            166506,
            "Implementación Gradual",
            "Ley 2101 de 2021 · art. 3",
        ),
        "salario" => (
            "salario",
            199983,
            "ELEMENTOS INTEGRANTES",
            "Código Sustantivo del Trabajo · art. 127",
        ),
        "maternidad" => (
            "maternidad",
            260676,
            "Relaciones que regula",
            "Ley 2466 de 2025 · ámbito",
        ),
        "estabilidad" => (
            "estabilidad",
            260676,
            "Relaciones que regula",
            "Ley 2466 de 2025 · ámbito",
        ),
        "contrato" => (
            "contrato",
            260676,
            "Contratos a término fijo",
            "Ley 2466 de 2025 · art. 6",
        ),
        _ => return None,
    };
    let client = Client::builder()
        .timeout(Duration::from_secs(5))
        .redirect(redirect::Policy::none())
        .build()
        .ok()?;
    let url = format!("https://www.funcionpublica.gov.co/eva/gestornormativo/norma.php?i={law}");
    let feed = format!("https://cortesuprema.gov.co/?s={word}&feed=rss2");
    #[cfg(target_os = "macos")]
    let request = tokio::task::spawn_blocking(move || statute_html(law));
    #[cfg(not(target_os = "macos"))]
    let html = get(&client, &url).await;
    let news = get(&client, &feed)
        .await
        .filter(|s| s.contains("<rss") && s.contains("</rss>"))
        .map(|s| court(&s, word));
    #[cfg(target_os = "macos")]
    let html = request.await.ok().flatten();
    let statute = html.map(|html| plain(&html)).and_then(|text| {
        let (_, tail) = text.split_once(heading)?;
        if tail.len() < 100 {
            return None;
        }
        let excerpt = tail.chars().take(1800).collect::<String>();
        Some(json!({"title":title,"url":url,"excerpt":format!("{heading} {excerpt}…")}))
    });
    Some(json!({"statute":statute,"court":news}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filters_and_bounds() {
        let item="<item><title>Prueba</title><link>https://cortesuprema.gov.co/nota/</link><pubDate>hoy</pubDate><description><![CDATA[<p>Despido laboral</p>]]></description></item>";
        assert_eq!(court(&item.repeat(6), "despido").len(), 3);
        assert!(court(&item.replace(".gov.co/", ".gov.co.ejemplo/"), "despido").is_empty());
        assert!(court(item, "acoso").is_empty());
    }
}
