import formData from 'form-data';
import Mailgun from 'mailgun.js';

const mailgun = new Mailgun(formData);

const getClient = () => {
  if (!process.env.MAILGUN_API_KEY) throw new Error('MAILGUN_API_KEY missing');

  return mailgun.client({
    username: 'api',
    key: String(process.env.MAILGUN_API_KEY || '').trim(),
    url: String(process.env.MAILGUN_API_URL || 'https://api.mailgun.net').trim()
  });
};

export const sendMailgunEmail = async ({ to, subject, html, text, attachments = [], from: customFrom }) => {
  if (!process.env.MAILGUN_DOMAIN) throw new Error('MAILGUN_DOMAIN missing');
  const from = String(customFrom || process.env.MAILGUN_FROM_EMAIL || '').trim();
  if (!from) throw new Error('MAILGUN_FROM_EMAIL missing');

  const mg = getClient();

  const toList = Array.isArray(to) ? to : String(to || '').split(',').map((e) => e.trim()).filter(Boolean);

  const payload = {
    from,
    to: toList,
    subject,
    html,
    text: text || '',
    'o:tracking': true,
    'o:tracking-clicks': true,
    'o:tracking-opens': true
  };
  if (Array.isArray(attachments) && attachments.length) {
    payload.attachment = attachments.map((att) => ({
      filename: att.filename,
      data: Buffer.isBuffer(att.data) ? att.data : Buffer.from(att.data, 'base64'),
      contentType: att.contentType || 'application/pdf'
    }));
  }

  return await mg.messages.create(String(process.env.MAILGUN_DOMAIN).trim(), payload);
};
