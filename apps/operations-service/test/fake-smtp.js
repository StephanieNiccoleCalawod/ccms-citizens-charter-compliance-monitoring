import { createServer } from 'node:net';

// A tiny SMTP server that records what a client says.
export async function smtpServer({ rejectRcpt = false, dropFinalReply = false } = {}) {
  const log = [];
  const server = createServer((socket) => {
    let buffer = '';
    let data = false;
    socket.write('220 test ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      for (;;) {
        if (data) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end < 0) break;
          log.push(`DATA:${buffer.slice(0, end)}`);
          buffer = buffer.slice(end + 5);
          data = false;
          if (dropFinalReply) return socket.destroy();
          socket.write('250 queued\r\n');
          continue;
        }
        const at1 = buffer.indexOf('\r\n');
        if (at1 < 0) break;
        const line = buffer.slice(0, at1);
        buffer = buffer.slice(at1 + 2);
        log.push(line);
        if (/^EHLO/i.test(line)) socket.write('250-test\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n');
        else if (/^AUTH PLAIN/i.test(line)) socket.write('235 ok\r\n');
        else if (/^MAIL FROM/i.test(line)) socket.write('250 ok\r\n');
        else if (/^RCPT TO/i.test(line)) socket.write(rejectRcpt ? '550 no such user\r\n' : '250 ok\r\n');
        else if (/^DATA/i.test(line)) {
          data = true;
          socket.write('354 go\r\n');
        } else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
        else socket.write('500 what\r\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { log, port: server.address().port, close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }) };
}
