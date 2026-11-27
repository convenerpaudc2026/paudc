/**
 * PAUDC 2026 — rebuild form submissions from the admin notification emails.
 *
 * One-off recovery tool. Paste it into the shared form script's project (it
 * uses that project's SHEET_ID), then run recoverFromEmails from the editor
 * while signed in as the account that receives ADMIN_EMAIL notifications.
 *
 * It reads every "[PAUDC 2026] New … Submission" email received after the
 * newest row in Sheet1 (and, if the live script now writes to another tab,
 * before that tab's first row) and writes them, oldest first, to a "Recovered" tab in
 * Sheet1's column layout, plus the Gmail message ID. It is safe to run again:
 * messages already in the Recovered tab are skipped, and so are the website
 * test submissions named "TEST - please delete …".
 */
function recoverFromEmails() {
  const ss = SpreadsheetApp.openById(SHEET_ID);

  // Only recover what arrived after the newest row Sheet1 actually received.
  const main = ss.getSheetByName("Sheet1");
  let lastSaved = new Date(0);
  if (main && main.getLastRow() > 1) {
    main.getRange(2, 1, main.getLastRow() - 1, 1).getValues().forEach(function (r) {
      if (r[0] instanceof Date && r[0] > lastSaved) lastSaved = r[0];
    });
  }
  // ...and before the first row of the tab the live script now writes to
  // (SHEET_NAME), so submissions saved there aren't recovered twice.
  let resumed = null;
  const liveName = typeof SHEET_NAME === "string" ? SHEET_NAME : "Sheet1";
  const live = liveName !== "Sheet1" ? ss.getSheetByName(liveName) : null;
  if (live && live.getLastRow() > 1) {
    live.getRange(2, 1, live.getLastRow() - 1, 1).getValues().forEach(function (r) {
      if (r[0] instanceof Date && (!resumed || r[0] < resumed)) resumed = r[0];
    });
  }
  console.log("Recovering notification emails received after " + lastSaved
    + (resumed ? " and before " + resumed + " (when \"" + liveName + "\" started receiving rows)" : ""));

  let out = ss.getSheetByName("Recovered");
  if (!out) {
    out = ss.insertSheet("Recovered");
    out.appendRow([
      "Timestamp", "Form Type", "Registration Type", "Primary Email", "Contact Emails",
      "Name", "Phone", "Institution", "Country", "Team/Role", "Message", "Addressed To",
      "Status", "Invite Status", "Gmail message ID",
    ]);
  }
  const done = {};
  if (out.getLastRow() > 1) {
    out.getRange(2, 15, out.getLastRow() - 1, 1).getValues().forEach(function (r) { done[r[0]] = true; });
  }

  const after = Utilities.formatDate(new Date(lastSaved.getTime() - 86400000), "GMT", "yyyy/MM/dd");
  const query = "subject:(PAUDC 2026 New Submission) after:" + after;
  const rows = [];
  const counts = {};
  let skipped = 0;

  for (let start = 0; ; start += 100) {
    const threads = GmailApp.search(query, start, 100);
    if (!threads.length) break;
    GmailApp.getMessagesForThreads(threads).forEach(function (messages) {
      messages.forEach(function (m) {
        if (!/^\[PAUDC 2026\] New .+ Submission$/.test(m.getSubject())) return;
        if (m.getDate() <= lastSaved || (resumed && m.getDate() >= resumed) || done[m.getId()]) { skipped++; return; }
        const d = parseAdminEmail_(m.getPlainBody());
        if (!d || /^TEST - please delete/.test(d.name)) { skipped++; return; }
        done[m.getId()] = true;
        counts[d.type || "unknown"] = (counts[d.type || "unknown"] || 0) + 1;
        rows.push([
          m.getDate(), d.type, d.registrationType, d.email, d.contactEmails, d.name, d.phone,
          d.institution, d.country, d.team, d.message, d.addressedTo,
          "recovered from email", "", m.getId(),
        ]);
      });
    });
  }

  rows.sort(function (a, b) { return a[0] - b[0]; });
  if (rows.length) out.getRange(out.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  console.log("Recovered " + rows.length + " submissions into the Recovered tab: " + JSON.stringify(counts));
  console.log("Skipped " + skipped + " (already recovered, older than Sheet1's last row, or website tests).");
}

/** Parse the body written by sendAdminNotificationEmail back into fields. */
function parseAdminEmail_(body) {
  const text = String(body).replace(/\r\n/g, "\n");
  if (text.indexOf("A new form submission has been received") === -1) return null;

  // Single-line fields are only read from the part before the free-text
  // blocks, so a comment containing "Name: …" can't be mistaken for a field.
  const ends = ["\nAddressed To:\n", "\nEmbassy / Consulate:\n", "\n\nMessage / Comments:\n",
    "\n\nPassport & Travel Details:\n", "\n\nView sheet:"]
    .map(function (marker) { return text.indexOf(marker); })
    .filter(function (i) { return i >= 0; });
  const header = text.slice(0, ends.length ? Math.min.apply(null, ends) : text.length);

  function field(labels) {
    for (let i = 0; i < labels.length; i++) {
      const m = header.match(new RegExp("^" + labels[i] + ":[ \\t]+(.*)$", "m"));
      if (m) { const v = m[1].trim(); return v === "—" ? "" : v; }
    }
    return "";
  }

  const addressed = text.match(/\n(?:Addressed To|Embassy \/ Consulate):\n([\s\S]*?)\n(?=\n(?:Message \/ Comments|Passport & Travel Details):\n|\nView sheet:)/);
  const message = text.match(/\n\n(?:Message \/ Comments|Passport & Travel Details):\n([\s\S]*?)\n\nView sheet:/);

  return {
    type: field(["Form Type"]),
    registrationType: field(["Registration Type"]),
    email: field(["Primary Email"]),
    contactEmails: field(["All Contact Emails"]),
    name: field(["Name"]),
    phone: field(["Phone"]),
    institution: field(["Institution"]),
    country: field(["Country", "Nationality"]),
    team: field(["Team / Role", "Role"]) || field(["Subject"]),
    message: message ? message[1].trim() : "",
    addressedTo: addressed ? addressed[1].trim() : "",
  };
}
