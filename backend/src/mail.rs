//! Reading a full message (MIME → text / HTML / attachments) and building outgoing messages.

use crate::imapx::{decode_header_text, err, Sess};
use crate::model::*;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use lettre::message::{header::ContentType, Attachment as MailAttachment, Mailbox, Message, MultiPart, SinglePart};
use mailparse::{MailAddr, MailHeaderMap, ParsedMail};
use regex::Regex;

/// Inline (cid:) images up to this size are delivered with the message so it renders at once.
const INLINE_LIMIT: usize = 8 * 1024 * 1024;

struct Walk {
    text: String,
    html: String,
    attachments: Vec<AttachmentData>,
    ics: String,
}

fn is_attachment_part(p: &ParsedMail<'_>, ct: &str, filename: &Option<String>, content_id: &Option<String>) -> bool {
    let disp = p.get_content_disposition();
    disp.disposition == mailparse::DispositionType::Attachment
        || filename.is_some()
        || (ct.starts_with("image/") && content_id.is_some())
        || ct == "message/rfc822"
}

fn estimate_size(p: &ParsedMail<'_>) -> usize {
    let enc = p.headers.iter().find(|h| h.get_key().eq_ignore_ascii_case("Content-Transfer-Encoding")).map(|h| h.get_value().to_lowercase());
    let raw = p.raw_bytes.len();
    let body_len = p.raw_bytes.len().saturating_sub(p.headers.iter().map(|h| h.get_key_ref().len() + h.get_value_raw().len() + 4).sum::<usize>());
    let _ = raw;
    match enc.as_deref() {
        Some("base64") => body_len / 4 * 3,
        _ => body_len,
    }
}

fn walk(p: &ParsedMail<'_>, w: &mut Walk, with_data: bool) {
    let ct = p.ctype.mimetype.to_lowercase();
    let disp = p.get_content_disposition();
    let raw_name = disp.params.get("filename").cloned().or_else(|| p.ctype.params.get("name").cloned());
    let filename = raw_name.map(|n| decode_header_text(Some(n.as_bytes())));
    let content_id = p
        .headers
        .iter()
        .find(|h| h.get_key().eq_ignore_ascii_case("Content-ID"))
        .map(|h| h.get_value().trim().trim_start_matches('<').trim_end_matches('>').to_string())
        .filter(|v| !v.is_empty());

    if p.subparts.is_empty() && w.ics.is_empty() && (ct == "text/calendar" || ct == "application/ics" || filename.as_deref().map(|n| n.to_lowercase().ends_with(".ics")).unwrap_or(false)) {
        if let Ok(b) = p.get_body() {
            if b.contains("BEGIN:VCALENDAR") {
                w.ics = b;
            }
        }
    }
    if p.subparts.is_empty() || ct == "message/rfc822" {
        if is_attachment_part(p, &ct, &filename, &content_id) {
            // Gmail on the web marks pasted/inline pictures "attachment" yet references them with cid: — the Content-ID decides.
            let inline = ct.starts_with("image/") && content_id.is_some();
            let want_data = with_data || (inline && estimate_size(p) <= INLINE_LIMIT);
            let (data, size) = if want_data {
                match p.get_body_raw() {
                    Ok(b) => (BASE64.encode(&b), b.len()),
                    Err(_) => (String::new(), 0),
                }
            } else {
                (String::new(), estimate_size(p))
            };
            let fallback = if ct == "message/rfc822" { "forwarded-message.eml" } else if inline { "inline-image" } else { "attachment" };
            let index = w.attachments.len() as u32;
            w.attachments.push(AttachmentData {
                index,
                filename: filename.unwrap_or_else(|| fallback.to_string()),
                content_type: ct,
                data_base64: data,
                size,
                content_id,
                inline,
            });
            return;
        }
        if let Ok(body) = p.get_body() {
            if ct == "text/plain" && w.text.is_empty() {
                w.text = body;
            } else if ct == "text/html" && w.html.is_empty() {
                w.html = body;
            }
        }
        return;
    }
    for sp in &p.subparts {
        walk(sp, w, with_data);
    }
}

fn header(p: &ParsedMail<'_>, name: &str) -> String {
    p.headers.get_first_value(name).unwrap_or_default().trim().to_string()
}

/// (display names joined, addresses joined) for a header such as `To:`.
fn address_summary(value: &str) -> (String, String) {
    let mut names = Vec::new();
    let mut emails = Vec::new();
    if let Ok(list) = mailparse::addrparse(value) {
        for a in list.iter() {
            match a {
                MailAddr::Single(s) => {
                    emails.push(s.addr.clone());
                    names.push(s.display_name.clone().filter(|n| !n.is_empty()).unwrap_or_else(|| s.addr.clone()));
                }
                MailAddr::Group(g) => {
                    for s in &g.addrs {
                        emails.push(s.addr.clone());
                        names.push(s.display_name.clone().filter(|n| !n.is_empty()).unwrap_or_else(|| s.addr.clone()));
                    }
                }
            }
        }
    }
    if names.is_empty() && !value.trim().is_empty() {
        return (value.trim().to_string(), value.trim().to_string());
    }
    (names.join(", "), emails.join(", "))
}

// Downloaded messages are kept in memory (and, in the Android build, in the app's private storage): opening a message or its attachments
// afterwards needs no second download. The same message under several Gmail labels is stored once.
struct RawCache {
    map: std::collections::HashMap<(String, u32), std::sync::Arc<Vec<u8>>>,
    order: std::collections::VecDeque<(String, u32)>,
    by_msgid: std::collections::HashMap<String, (String, u32)>,
    bytes: usize,
}
static RAW: std::sync::Mutex<Option<RawCache>> = std::sync::Mutex::new(None);
pub const RAW_MAX_BYTES: usize = 600 * 1024 * 1024;
const RAW_ONE_MAX: usize = 40 * 1024 * 1024;

fn with_raw<R>(f: impl FnOnce(&mut RawCache) -> R) -> R {
    let mut g = RAW.lock().unwrap_or_else(|p| p.into_inner());
    let c = g.get_or_insert_with(|| RawCache { map: Default::default(), order: Default::default(), by_msgid: Default::default(), bytes: 0 });
    f(c)
}

impl RawCache {
    fn insert(&mut self, key: (String, u32), data: std::sync::Arc<Vec<u8>>, msgid: &str) {
        if let Some(old) = self.map.remove(&key) {
            self.order.retain(|k| *k != key);
            if std::sync::Arc::strong_count(&old) == 1 {
                self.bytes = self.bytes.saturating_sub(old.len());
            }
        }
        if std::sync::Arc::strong_count(&data) == 1 {
            self.bytes += data.len();
        }
        if !msgid.is_empty() {
            self.by_msgid.insert(msgid.to_string(), key.clone());
        }
        self.order.push_back(key.clone());
        self.map.insert(key, data);
        while self.bytes > RAW_MAX_BYTES || self.order.len() > 4000 {
            let Some(k) = self.order.pop_front() else { break };
            if let Some(v) = self.map.remove(&k) {
                if std::sync::Arc::strong_count(&v) == 1 {
                    self.bytes = self.bytes.saturating_sub(v.len());
                }
            }
            self.by_msgid.retain(|_, v| *v != k);
        }
    }
}

// ---- on-disk copy (Android build): messages survive restarts, so they open at once and offline.
static DISK: std::sync::Mutex<Option<std::path::PathBuf>> = std::sync::Mutex::new(None);
const DISK_MAX_BYTES: u64 = 400 * 1024 * 1024;
const DISK_ONE_MAX: usize = 15 * 1024 * 1024;

pub fn disk_init(dir: std::path::PathBuf) {
    let _ = std::fs::create_dir_all(&dir);
    *DISK.lock().unwrap_or_else(|p| p.into_inner()) = Some(dir.clone());
    std::thread::spawn(move || {
        // keep the newest files within the size budget
        let mut files: Vec<(std::time::SystemTime, u64, std::path::PathBuf)> = Vec::new();
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                if let Ok(md) = e.metadata() {
                    files.push((md.modified().unwrap_or(std::time::UNIX_EPOCH), md.len(), e.path()));
                }
            }
        }
        let total: u64 = files.iter().map(|f| f.1).sum();
        if total > DISK_MAX_BYTES {
            files.sort_by_key(|f| f.0);
            let mut t = total;
            for f in files {
                if t <= DISK_MAX_BYTES * 3 / 4 {
                    break;
                }
                let _ = std::fs::remove_file(&f.2);
                t = t.saturating_sub(f.1);
            }
        }
    });
}

fn disk_key(ck: &str, uid: u32, msgid: &str) -> String {
    if msgid.is_empty() {
        format!("{ck}|{uid}")
    } else {
        format!("{}|m|{msgid}", ck.split('\u{1}').next().unwrap_or(""))
    }
}

fn disk_path(key: &str) -> Option<std::path::PathBuf> {
    let dir = DISK.lock().unwrap_or_else(|p| p.into_inner()).clone()?;
    let (mut h1, mut h2) = (0xcbf29ce484222325u64, 0x84222325cbf29ce4u64);
    for b in key.bytes() {
        h1 = (h1 ^ b as u64).wrapping_mul(0x100000001b3);
        h2 = (h2 ^ b as u64).wrapping_mul(0x9e3779b97f4a7c15).rotate_left(5);
    }
    Some(dir.join(format!("{h1:016x}{h2:016x}.eml")))
}

fn disk_write(key: &str, raw: &[u8]) {
    if raw.len() > DISK_ONE_MAX {
        return;
    }
    let Some(p) = disk_path(key) else { return };
    if p.exists() {
        return;
    }
    let tmp = p.with_extension("tmp");
    let mut data = Vec::with_capacity(raw.len() + key.len() + 1);
    data.extend_from_slice(key.as_bytes());
    data.push(b'\n');
    data.extend_from_slice(raw);
    if std::fs::write(&tmp, &data).is_ok() {
        let _ = std::fs::rename(&tmp, &p);
    }
}

fn disk_read(key: &str) -> Option<Vec<u8>> {
    let p = disk_path(key)?;
    let data = std::fs::read(&p).ok()?;
    let k = key.as_bytes();
    if data.len() > k.len() && &data[..k.len()] == k && data[k.len()] == b'\n' {
        Some(data[k.len() + 1..].to_vec())
    } else {
        None
    }
}

fn disk_has(key: &str) -> bool {
    disk_path(key).map(|p| p.exists()).unwrap_or(false)
}

fn disk_clear_scope(scope: &str) {
    // Removing credentials: forget this account's cached messages (files are named by hash, so clear all when unsure).
    let _ = scope;
    if let Some(dir) = DISK.lock().unwrap_or_else(|p| p.into_inner()).clone() {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for e in rd.flatten() {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

pub fn raw_put(ck: &str, uid: u32, raw: &[u8]) {
    raw_put_id(ck, uid, "", raw);
}

pub fn raw_put_id(ck: &str, uid: u32, msgid: &str, raw: &[u8]) {
    if raw.len() > RAW_ONE_MAX {
        return;
    }
    disk_write(&disk_key(ck, uid, msgid), raw);
    with_raw(|c| c.insert((ck.to_string(), uid), std::sync::Arc::new(raw.to_vec()), msgid));
}

pub fn raw_get(ck: &str, uid: u32, msgid: &str) -> Option<std::sync::Arc<Vec<u8>>> {
    if let Some(v) = with_raw(|c| c.map.get(&(ck.to_string(), uid)).cloned()) {
        return Some(v);
    }
    let data = std::sync::Arc::new(disk_read(&disk_key(ck, uid, msgid))?);
    with_raw(|c| c.insert((ck.to_string(), uid), data.clone(), msgid));
    Some(data)
}

/// True when this message (by Gmail message id) is already held under another label; it is then shared, not downloaded again.
pub fn raw_alias(ck: &str, uid: u32, msgid: &str) -> bool {
    if msgid.is_empty() {
        return false;
    }
    let mem = with_raw(|c| {
        let Some(src) = c.by_msgid.get(msgid).cloned() else { return false };
        let Some(data) = c.map.get(&src).cloned() else { return false };
        c.insert((ck.to_string(), uid), data, msgid);
        true
    });
    mem || disk_has(&disk_key(ck, uid, msgid))
}

pub fn raw_has(ck: &str, uid: u32, msgid: &str) -> bool {
    with_raw(|c| c.map.contains_key(&(ck.to_string(), uid))) || disk_has(&disk_key(ck, uid, msgid))
}

pub fn raw_clear() {
    with_raw(|c| {
        c.map.clear();
        c.order.clear();
        c.by_msgid.clear();
        c.bytes = 0;
    });
}

pub fn raw_clear_disk(scope: &str) {
    raw_clear();
    disk_clear_scope(scope);
}

fn full_message(sess: &mut Sess, folder: &str, ck: &str, uid: u32, msgid: &str) -> Result<(Vec<u8>, Vec<String>), String> {
    sess.select(folder).map_err(err)?;
    let fetched = sess.uid_fetch(uid.to_string(), "(UID FLAGS BODY.PEEK[])").map_err(err)?;
    let m = fetched.iter().next().ok_or("This message no longer exists on the server")?;
    let body = m.body().ok_or("Gmail did not return the message body")?.to_vec();
    let flags = crate::imapx::normalize_flags(&m.flags().iter().map(|f| f.to_string()).collect::<Vec<_>>());
    raw_put_id(ck, uid, msgid, &body);
    Ok((body, flags))
}

/// Download one message into the memory cache without decoding or marking it read.
pub fn prefetch(sess: &mut Sess, folder: &str, ck: &str, uid: u32, msgid: &str) -> Result<(), String> {
    if raw_has(ck, uid, msgid) || raw_alias(ck, uid, msgid) {
        return Ok(());
    }
    sess.select(folder).map_err(err)?;
    let fetched = sess.uid_fetch(uid.to_string(), "(UID BODY.PEEK[])").map_err(err)?;
    if let Some(m) = fetched.iter().next() {
        if let Some(b) = m.body() {
            raw_put_id(ck, uid, msgid, b);
        }
    }
    Ok(())
}

/// Decode an already downloaded message (no network).
pub fn decode_message(raw: &[u8], folder: &str, uid: u32, thread_id: Option<String>, flags: Vec<String>) -> Result<MailDetail, String> {
    let parsed = mailparse::parse_mail(raw).map_err(err)?;
    let mut w = Walk { text: String::new(), html: String::new(), attachments: Vec::new(), ics: String::new() };
    walk(&parsed, &mut w, false);
    if w.text.is_empty() && !w.html.is_empty() {
        w.text = "This message contains HTML content. Use the HTML view to read it.".into();
    }
    let (from, email) = address_summary(&header(&parsed, "From"));
    let (_, to) = address_summary(&header(&parsed, "To"));
    let (_, cc) = address_summary(&header(&parsed, "Cc"));
    let (_, bcc) = address_summary(&header(&parsed, "Bcc"));
    let (_, reply_to) = address_summary(&header(&parsed, "Reply-To"));
    let date_header = header(&parsed, "Date");
    let date = mailparse::dateparse(&date_header).map(iso_date).unwrap_or(date_header);
    Ok(MailDetail {
        uid,
        folder: folder.to_string(),
        thread_id,
        from,
        email,
        to,
        cc,
        bcc,
        reply_to,
        subject: header(&parsed, "Subject"),
        date,
        flags,
        text: w.text,
        html: w.html,
        message_id: header(&parsed, "Message-ID"),
        references: header(&parsed, "References"),
        attachments: w.attachments,
        calendar: w.ics,
    })
}

/// Download and decode one message. Marks it as read on the server unless `mark_seen` is false.
pub fn fetch_message(sess: &mut Sess, folder: &str, ck: &str, uid: u32, thread_id: Option<String>, mark_seen: bool, msgid: &str) -> Result<MailDetail, String> {
    let (raw, mut flags) = full_message(sess, folder, ck, uid, msgid)?;
    if mark_seen && !flags.iter().any(|f| f.eq_ignore_ascii_case("Seen")) {
        sess.uid_store(uid.to_string(), "+FLAGS.SILENT (\\Seen)").map_err(err)?;
        flags.push("Seen".into());
    }
    decode_message(&raw, folder, uid, thread_id, flags)
}

/// Fetch one attachment (with data) of a message by its index in `MailDetail.attachments`.
pub fn attachment_from_raw(raw: &[u8], index: u32) -> Result<AttachmentData, String> {
    let parsed = mailparse::parse_mail(raw).map_err(err)?;
    let mut w = Walk { text: String::new(), html: String::new(), attachments: Vec::new(), ics: String::new() };
    walk(&parsed, &mut w, true);
    w.attachments.into_iter().find(|a| a.index == index).ok_or_else(|| "Attachment not found".to_string())
}

pub fn fetch_attachment(sess: &mut Sess, folder: &str, ck: &str, uid: u32, index: u32) -> Result<AttachmentData, String> {
    let (raw, _) = full_message(sess, folder, ck, uid, "")?;
    let parsed = mailparse::parse_mail(&raw).map_err(err)?;
    let mut w = Walk { text: String::new(), html: String::new(), attachments: Vec::new(), ics: String::new() };
    walk(&parsed, &mut w, true);
    w.attachments.into_iter().find(|a| a.index == index).ok_or_else(|| "Attachment not found".to_string())
}

// ------------------------------------------------------------------- previews

fn strip_html(h: &str) -> String {
    let mut s = h.to_string();
    for pat in [r"(?is)<!--.*?-->", r"(?is)<style[^>]*>.*?</style>", r"(?is)<script[^>]*>.*?</script>", r"(?is)<head[^>]*>.*?</head>", r"(?is)<style[^>]*>.*$"] {
        if let Ok(re) = Regex::new(pat) {
            s = re.replace_all(&s, " ").into_owned();
        }
    }
    let s = Regex::new(r"(?s)<[^>]*>?").map(|re| re.replace_all(&s, " ").into_owned()).unwrap_or(s);
    s.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&zwnj;", "").replace("&#8203;", "")
}

/// A short plain-text summary of the start of a (possibly truncated) raw message.
pub fn preview_of(raw: &[u8]) -> String {
    let parsed = match mailparse::parse_mail(raw) {
        Ok(p) => p,
        Err(_) => return String::new(),
    };
    let mut w = Walk { text: String::new(), html: String::new(), attachments: Vec::new(), ics: String::new() };
    walk(&parsed, &mut w, false);
    let src = if !w.text.trim().is_empty() { w.text.lines().filter(|l| !l.trim_start().starts_with('>')).collect::<Vec<_>>().join(" ") } else { strip_html(&w.html) };
    let flat: String = src.split_whitespace().collect::<Vec<_>>().join(" ");
    let flat = Regex::new(r"[\u{200B}-\u{200F}\u{034F}\u{00AD}\u{FEFF}\u{2007}]+").map(|re| re.replace_all(&flat, "").into_owned()).unwrap_or(flat);
    let flat = flat.trim();
    flat.chars().take(260).collect()
}

/// Fetch the first bytes of several messages of one folder and summarise each.
pub fn fetch_previews(sess: &mut Sess, folder: &str, uids: &[u32]) -> Result<Vec<(u32, String)>, String> {
    if uids.is_empty() {
        return Ok(vec![]);
    }
    sess.select(folder).map_err(err)?;
    let fetched = sess.uid_fetch(crate::imapx::uid_set(uids), "(UID BODY.PEEK[]<0.32768>)").map_err(err)?;
    let mut out: Vec<(u32, String)> = Vec::new();
    for m in fetched.iter() {
        if let Some(u) = m.uid {
            out.push((u, m.body().map(preview_of).unwrap_or_default()));
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------- outgoing

pub fn safe_filename(s: &str) -> String {
    let base = s.rsplit(['/', '\\']).next().unwrap_or("attachment.bin");
    let clean: String = base.chars().filter(|c| !c.is_control() && *c != '/' && *c != '\\').take(180).collect();
    if clean.trim().is_empty() {
        "attachment.bin".into()
    } else {
        clean
    }
}

fn parse_mailboxes(list: &str) -> Result<Vec<Mailbox>, String> {
    let list = list.replace(';', ",");
    if list.trim().is_empty() {
        return Ok(vec![]);
    }
    let parsed = mailparse::addrparse(&list).map_err(|e| format!("Invalid address list: {e}"))?;
    let mut out = Vec::new();
    let mut push = |name: Option<String>, addr: &str| -> Result<(), String> {
        let address: lettre::Address = addr.trim().parse().map_err(|e| format!("Invalid address “{addr}”: {e}"))?;
        out.push(Mailbox::new(name.filter(|n| !n.is_empty()), address));
        Ok(())
    };
    for a in parsed.iter() {
        match a {
            MailAddr::Single(s) => push(s.display_name.clone(), &s.addr)?,
            MailAddr::Group(g) => {
                for s in &g.addrs {
                    push(s.display_name.clone(), &s.addr)?;
                }
            }
        }
    }
    Ok(out)
}

/// Replace `data:image/...;base64,...` URLs in the HTML by `cid:` references. Gmail (and most
/// clients) do not display data: images, so each becomes a proper inline MIME part.
pub fn extract_inline_images(html: &str) -> (String, Vec<(String, ContentType, Vec<u8>)>) {
    let re = Regex::new(r"data:(image/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)").expect("valid regex");
    let mut images = Vec::new();
    let stamp = chrono::Utc::now().timestamp_millis();
    let out = re.replace_all(html, |caps: &regex::Captures<'_>| {
        let mime = caps[1].to_string();
        let cleaned: String = caps[2].chars().filter(|c| !c.is_whitespace()).collect();
        match (BASE64.decode(cleaned.as_bytes()), ContentType::parse(&mime)) {
            (Ok(bytes), Ok(ct)) => {
                let cid = format!("mdimg{}-{}@maildesk.local", images.len() + 1, stamp);
                images.push((cid.clone(), ct, bytes));
                format!("cid:{cid}")
            }
            _ => caps[0].to_string(),
        }
    });
    (out.into_owned(), images)
}

pub fn build_message(req: &SendRequest, require_recipient: bool) -> Result<Message, String> {
    let username = req.username.trim().to_lowercase();
    let sender_addr = req.from_email.as_deref().filter(|s| !s.trim().is_empty()).unwrap_or(&username).trim().to_lowercase();
    let sender_name = req
        .from_name
        .as_deref()
        .map(|n| n.replace(['<', '>', '\n', '\r'], "").trim().to_string())
        .filter(|n| !n.is_empty());
    let sender_address = sender_addr.parse::<lettre::Address>().map_err(|e| format!("Invalid sender address: {e}"))?;
    let from = Mailbox::new(sender_name, sender_address.clone());

    let mut b = Message::builder().from(from).subject(req.subject.as_str()).date_now();
    let to = parse_mailboxes(&req.to)?;
    let cc = parse_mailboxes(req.cc.as_deref().unwrap_or(""))?;
    let bcc = parse_mailboxes(req.bcc.as_deref().unwrap_or(""))?;
    let any_recipient = !(to.is_empty() && cc.is_empty() && bcc.is_empty());
    if require_recipient && to.is_empty() && cc.is_empty() && bcc.is_empty() {
        return Err("Enter at least one valid recipient".into());
    }
    for m in to {
        b = b.to(m);
    }
    for m in cc {
        b = b.cc(m);
    }
    for m in bcc {
        b = b.bcc(m);
    }
    if !any_recipient {
        // A draft may have no recipients yet. lettre insists on an SMTP envelope, so give it a
        // placeholder one; the envelope is never part of the formatted message we APPEND.
        let placeholder: lettre::Address = "draft@maildesk.invalid".parse().map_err(err)?;
        b = b.envelope(lettre::address::Envelope::new(Some(sender_address), vec![placeholder]).map_err(err)?);
    }
    if let Some(id) = req.in_reply_to.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        b = b.in_reply_to(id.to_string());
    }
    if let Some(refs) = req.references.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        b = b.references(refs.to_string());
    }

    let text = req.text.clone().unwrap_or_default();
    let html = req.html.clone().unwrap_or_default();
    let text_part = SinglePart::builder().header(ContentType::TEXT_PLAIN).body(text);

    let ics = req.ics.clone().filter(|s| s.contains("BEGIN:VCALENDAR"));
    let body: MultiPart = if let Some(ics) = ics {
        let method = req.ics_method.clone().unwrap_or_else(|| "REPLY".into()).chars().filter(|c| c.is_ascii_alphabetic()).collect::<String>();
        let ct = ContentType::parse(&format!("text/calendar; charset=UTF-8; method={method}")).map_err(err)?;
        MultiPart::alternative().singlepart(text_part).singlepart(SinglePart::builder().header(ct).body(ics))
    } else if html.trim().is_empty() {
        MultiPart::mixed().singlepart(text_part)
    } else {
        let (html, images) = extract_inline_images(&html);
        let html_part = SinglePart::builder().header(ContentType::TEXT_HTML).body(html);
        if images.is_empty() {
            MultiPart::alternative().singlepart(text_part).singlepart(html_part)
        } else {
            let mut related = MultiPart::related().singlepart(html_part);
            for (cid, ct, bytes) in images {
                related = related.singlepart(MailAttachment::new_inline(cid).body(bytes, ct));
            }
            MultiPart::alternative().singlepart(text_part).multipart(related)
        }
    };

    let mut message_body = body;
    if let Some(items) = &req.attachments {
        if !items.is_empty() {
            if items.len() > 30 {
                return Err("A maximum of 30 attachments can be sent at once".into());
            }
            let mut mixed = MultiPart::mixed().multipart(message_body);
            for item in items {
                let bytes = BASE64
                    .decode(item.data_base64.as_bytes())
                    .map_err(|_| format!("Attachment {} is not valid base64", item.filename))?;
                if bytes.len() > 25 * 1024 * 1024 {
                    return Err(format!("Attachment {} exceeds the 25 MB per-file limit", item.filename));
                }
                let ct = ContentType::parse(&item.content_type)
                    .unwrap_or_else(|_| ContentType::parse("application/octet-stream").expect("valid fallback content type"));
                mixed = mixed.singlepart(MailAttachment::new(safe_filename(&item.filename)).body(bytes, ct));
            }
            message_body = mixed;
        }
    }
    b.multipart(message_body).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inline_images_become_cid_parts() {
        let html = r#"<p>Hi</p><img src="data:image/png;base64,iVBORw0KGgo=" width="10"><img src='data:image/gif;base64,R0lGODlh'>"#;
        let (out, images) = extract_inline_images(html);
        assert_eq!(images.len(), 2);
        assert!(!out.contains("data:image"));
        assert!(out.contains("cid:mdimg1-"));
        assert!(out.contains("cid:mdimg2-"));
    }

    fn req(html: &str) -> SendRequest {
        SendRequest {
            username: "me@gmail.com".into(),
            from_email: None,
            from_name: Some("Me".into()),
            to: "\"Doe, John\" <john@example.com>; Ann <ann@example.com>".into(),
            cc: None,
            bcc: None,
            subject: "Hello".into(),
            text: Some("plain".into()),
            html: Some(html.into()),
            in_reply_to: Some("<abc@example.com>".into()),
            references: Some("<abc@example.com>".into()),
            attachments: None,
            ics: None,
            ics_method: None,
        }
    }

    #[test]
    fn builds_threaded_multipart_message() {
        let m = build_message(&req(r#"<b>hi</b><img src="data:image/png;base64,iVBORw0KGgo=">"#), true).unwrap();
        let s = String::from_utf8_lossy(&m.formatted()).to_string();
        assert!(s.contains("In-Reply-To: <abc@example.com>"));
        assert!(s.contains("multipart/related"));
        assert!(s.contains("Content-ID"));
        // "Doe, John" contains a comma, so lettre RFC 2047-encodes the display name (base64 of "Doe, John")
        assert!(s.contains("=?utf-8?b?RG9lLCBKb2hu?="));
        assert!(s.contains("ann@example.com"));
    }

    #[test]
    fn rejects_missing_recipient_only_when_required() {
        let mut r = req("<p>x</p>");
        r.to = String::new();
        assert!(build_message(&r, true).is_err());
        assert!(build_message(&r, false).is_ok());
    }

    #[test]
    fn reads_nested_message() {
        let raw = b"From: Alice <alice@example.com>\r\nTo: bob@example.com\r\nSubject: =?UTF-8?Q?Caf=C3=A9?=\r\nContent-Type: multipart/mixed; boundary=b1\r\n\r\n--b1\r\nContent-Type: multipart/alternative; boundary=b2\r\n\r\n--b2\r\nContent-Type: text/plain\r\n\r\nplain body\r\n--b2\r\nContent-Type: text/html\r\n\r\n<p>html body</p>\r\n--b2--\r\n--b1\r\nContent-Type: application/pdf; name=\"r.pdf\"\r\nContent-Disposition: attachment; filename=\"r.pdf\"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQK\r\n--b1--\r\n";
        let parsed = mailparse::parse_mail(raw).unwrap();
        let mut w = Walk { text: String::new(), html: String::new(), attachments: vec![], ics: String::new() };
        walk(&parsed, &mut w, false);
        assert_eq!(w.text.trim(), "plain body");
        assert_eq!(w.html.trim(), "<p>html body</p>");
        assert_eq!(w.attachments.len(), 1);
        assert_eq!(w.attachments[0].filename, "r.pdf");
        assert!(w.attachments[0].data_base64.is_empty());
        let mut w2 = Walk { text: String::new(), html: String::new(), attachments: vec![], ics: String::new() };
        walk(&parsed, &mut w2, true);
        assert_eq!(w2.attachments[0].size, 9);
        assert_eq!(header(&parsed, "Subject"), "Café");
    }

    #[test]
    fn gmail_web_inline_image_is_inline_even_when_marked_attachment() {
        let raw = b"From: A <a@x.com>\r\nTo: b@x.com\r\nSubject: t\r\nContent-Type: multipart/related; boundary=r1\r\n\r\n--r1\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<img src=\"cid:ii_abc123\">\r\n--r1\r\nContent-Type: image/png; name=\"image.png\"\r\nContent-Disposition: attachment; filename=\"image.png\"\r\nContent-Transfer-Encoding: base64\r\nContent-ID: <ii_abc123>\r\nX-Attachment-Id: ii_abc123\r\n\r\niVBORw0KGgo=\r\n--r1--\r\n";
        let d = decode_message(raw, "[Gmail]/Sent Mail", 1, None, vec![]).unwrap();
        assert_eq!(d.attachments.len(), 1);
        assert!(d.attachments[0].inline);
        assert_eq!(d.attachments[0].content_id.as_deref(), Some("ii_abc123"));
        assert!(!d.attachments[0].data_base64.is_empty());
    }

    #[test]
    fn preview_from_truncated_html_and_plain() {
        let html = b"From: a@b.c\r\nSubject: x\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html><head><style>.a{color:red}</style></head><body><p>Hello&nbsp;<b>world</b></p><p>Second line";
        assert_eq!(preview_of(html), "Hello world Second line");
        let plain = b"From: a@b.c\r\nContent-Type: multipart/alternative; boundary=zz\r\n\r\n--zz\r\nContent-Type: text/plain\r\n\r\nHi there\r\n> quoted\r\nBye\r\n--zz\r\nContent-Type: text/html\r\n\r\n<p>Hi there</p>";
        assert_eq!(preview_of(plain), "Hi there Bye");
    }

    #[test]
    fn captures_calendar_part_and_builds_reply() {
        let raw = b"From: o@x.com\r\nSubject: Invite\r\nContent-Type: multipart/mixed; boundary=b1\r\n\r\n--b1\r\nContent-Type: text/plain\r\n\r\nJoin us\r\n--b1\r\nContent-Type: text/calendar; method=REQUEST\r\n\r\nBEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n--b1--\r\n";
        let d = decode_message(raw, "INBOX", 1, None, vec![]).unwrap();
        assert!(d.calendar.contains("METHOD:REQUEST"));
        let mut r = req("");
        r.html = None;
        r.ics = Some("BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nEND:VCALENDAR".into());
        r.ics_method = Some("REPLY".into());
        let m = build_message(&r, true).unwrap();
        let f = String::from_utf8_lossy(&m.formatted()).to_string();
        assert!(f.contains("text/calendar") && f.contains("method=REPLY"), "{f}");
    }
}

#[cfg(test)]
mod disk_tests {
    use super::*;
    #[test]
    fn disk_cache_survives_memory_clear_and_keeps_accounts_apart() {
        let dir = std::env::temp_dir().join(format!("wdcache-{}", std::process::id()));
        disk_init(dir.clone());
        let (a, b) = ("a@x.com\u{1}INBOX", "b@x.com\u{1}INBOX");
        raw_put_id(a, 5, "", b"alpha");
        raw_put_id(b, 5, "", b"beta");
        raw_put_id(a, 9, "777", b"gamma");
        raw_clear(); // simulate a restart: memory empty, disk intact
        assert_eq!(raw_get(a, 5, "").unwrap().as_slice(), b"alpha");
        assert_eq!(raw_get(b, 5, "").unwrap().as_slice(), b"beta");
        assert!(raw_has(a, 9, "777"));
        // same Gmail message under another label shares the file
        assert_eq!(raw_get("a@x.com\u{1}All Mail", 42, "777").unwrap().as_slice(), b"gamma");
        assert!(raw_get(a, 6, "").is_none());
        let _ = std::fs::remove_dir_all(dir);
    }
}
