const nodemailer = require('nodemailer');
const fs = require('node:fs');
const tls = require('node:tls');

let transporter;

function getTransporter() {
  if (!transporter) {
    const tlsOptions = { rejectUnauthorized: true };
    if (process.env.SMTP_CA_FILE) {
      // Extend the default trust store so private relay CAs do not disable public roots.
      tlsOptions.ca = [...tls.rootCertificates, fs.readFileSync(process.env.SMTP_CA_FILE)];
    }
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT) || 587,
      secure: false,
      requireTLS: true,
      tls: tlsOptions,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

async function sendReport({ to, subject, html, csvAttachment }) {
  const t = getTransporter();
  const attachments = [];

  if (csvAttachment) {
    attachments.push({
      filename: csvAttachment.filename,
      content: csvAttachment.content,
      contentType: 'text/csv',
    });
  }

  await t.sendMail({
    from: process.env.EMAIL_FROM,
    to: Array.isArray(to) ? to.join(', ') : to,
    subject,
    html,
    attachments,
  });
}

function csvField(value) {
  if (value == null) return '';
  let text = String(value);
  // CSV quoting preserves field boundaries but does not prevent formula evaluation.
  if (typeof value !== 'number' && typeof value !== 'bigint' &&
      /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+@＝＋－＠-])/u.test(text)) {
    text = "'" + text;
  }
  return /[,;"\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function resultsToCsv(columns, rows) {
  const header = columns.map(csvField).join(',');
  const lines = rows.map(row => row.map(csvField).join(','));
  return [header, ...lines].join('\n');
}

module.exports = { sendReport, resultsToCsv };
