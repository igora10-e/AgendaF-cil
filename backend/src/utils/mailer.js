import nodemailer from 'nodemailer';

/** Cria o transporte SMTP (TLS obrigatório, timeouts curtos). Sem SMTP configurado retorna null. */
export function createMailer(smtp) {
  if (!smtp) return null;
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    requireTLS: smtp.port !== 465,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 15_000,
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2' },
    ...(smtp.user ? { auth: { user: smtp.user, pass: smtp.password } } : {}),
  });
  return {
    send: ({ to, subject, text }) => transport.sendMail({ from: smtp.from, to, subject, text }),
    close: () => transport.close(),
  };
}
