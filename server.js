const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');
const CONFIG_FILE = path.join(__dirname, 'config.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// ---------- парол ва сессиялар ----------
function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch (e) {
    return { password: 'kirish2026' };
  }
}
if (!fs.existsSync(CONFIG_FILE)) {
  fs.writeFileSync(CONFIG_FILE, JSON.stringify({ password: 'kirish2026' }, null, 2), 'utf8');
}

var sessions = new Set(); // амалдаги (кирган) сессия токенлари

function parseCookies(req) {
  var list = {};
  var rc = req.headers.cookie;
  if (rc) {
    rc.split(';').forEach(function (cookie) {
      var parts = cookie.split('=');
      var key = parts.shift().trim();
      list[key] = decodeURIComponent(parts.join('='));
    });
  }
  return list;
}

function isAuthed(req) {
  var cookies = parseCookies(req);
  return !!(cookies.session && sessions.has(cookies.session));
}

// ---------- локал файлда сақлаш ----------
function readData() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  } catch (e) {
    return { district: '', students: [] };
  }
}
function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), 'utf8');
}
if (!fs.existsSync(DATA_FILE)) writeData({ district: '', students: [] });

function uid() {
  return 's' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
}
function nextRegNumber(students) {
  var year = new Date().getFullYear();
  var maxNum = 0;
  students.forEach(function (s) {
    if (s.regNumber) {
      var num = parseInt(String(s.regNumber).split('/')[0], 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
  });
  return String(maxNum + 1).padStart(3, '0') + '/' + year;
}

function sendJSON(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req, cb) {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    try {
      cb(null, body ? JSON.parse(body) : {});
    } catch (e) {
      cb(e);
    }
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];

  // ---------- логин саҳифаси ва парол текшируви ----------
  if (url === '/login' && req.method === 'GET') {
    return fs.readFile(path.join(PUBLIC_DIR, 'login.html'), (err, content) => {
      if (err) { res.writeHead(404); return res.end('Топилмади'); }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(content);
    });
  }

  if (url === '/api/login' && req.method === 'POST') {
    return readBody(req, (err, body) => {
      if (err) return sendJSON(res, 400, { ok: false, error: 'invalid json' });
      const config = readConfig();
      if ((body.password || '') === config.password) {
        const token = crypto.randomBytes(24).toString('hex');
        sessions.add(token);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Set-Cookie': 'session=' + token + '; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax',
        });
        res.end(JSON.stringify({ ok: true }));
      } else {
        sendJSON(res, 401, { ok: false, error: 'Парол нотўғри' });
      }
    });
  }

  if (url === '/api/logout' && req.method === 'POST') {
    const cookies = parseCookies(req);
    if (cookies.session) sessions.delete(cookies.session);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': 'session=; Path=/; Max-Age=0',
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  // ---------- бундан кейинги ҳамма нарса ҳимояланган (парол керак) ----------
  if (!isAuthed(req)) {
    if (url.startsWith('/api/')) {
      return sendJSON(res, 401, { error: 'Тизимга киринг (парол керак)' });
    }
    res.writeHead(302, { Location: '/login' });
    return res.end();
  }

  // Барча маълумотни олиш
  if (url === '/api/data' && req.method === 'GET') {
    return sendJSON(res, 200, readData());
  }

  // Туман номини янгилаш
  if (url === '/api/district' && req.method === 'PUT') {
    return readBody(req, (err, body) => {
      if (err) return sendJSON(res, 400, { error: 'invalid json' });
      const data = readData();
      data.district = (body.district || '').trim();
      writeData(data);
      sendJSON(res, 200, { ok: true });
    });
  }

  // Янги ўқувчи қўшиш
  if (url === '/api/students' && req.method === 'POST') {
    return readBody(req, (err, body) => {
      if (err) return sendJSON(res, 400, { error: 'invalid json' });
      const data = readData();
      const student = {
        id: uid(),
        regNumber: nextRegNumber(data.students),
        fullName: body.fullName || '',
        school: body.school || '',
        className: body.className || '',
        status: 'Фаол',
        reason: body.reason || '',
        controlType: body.controlType || '',
        responsibleTeacher: body.responsibleTeacher || '',
        measures: body.measures || '',
        dateAdded: new Date().toISOString(),
        dischargeDate: null,
        dischargeReason: '',
        dischargedBy: '',
        notes: [],
      };
      data.students.push(student);
      writeData(data);
      sendJSON(res, 200, student);
    });
  }

  // Ёзувни таҳрирлаш / чиқариш / тиклаш
  const studentMatch = url.match(/^\/api\/students\/([^/]+)$/);
  if (studentMatch && req.method === 'PUT') {
    return readBody(req, (err, body) => {
      if (err) return sendJSON(res, 400, { error: 'invalid json' });
      const data = readData();
      const s = data.students.find((x) => x.id === studentMatch[1]);
      if (!s) return sendJSON(res, 404, { error: 'not found' });
      Object.assign(s, body);
      writeData(data);
      sendJSON(res, 200, s);
    });
  }

  // Изоҳ қўшиш (алоҳида, тўқнашувсиз)
  const noteMatch = url.match(/^\/api\/students\/([^/]+)\/notes$/);
  if (noteMatch && req.method === 'POST') {
    return readBody(req, (err, body) => {
      if (err) return sendJSON(res, 400, { error: 'invalid json' });
      const data = readData();
      const s = data.students.find((x) => x.id === noteMatch[1]);
      if (!s) return sendJSON(res, 404, { error: 'not found' });
      s.notes = s.notes || [];
      s.notes.push({ date: new Date().toISOString(), author: body.author || '', text: body.text || '' });
      writeData(data);
      sendJSON(res, 200, s);
    });
  }

  // Excel учун (сервер орқали ҳам, лекин browser-да XLSX билан яратилади)

  // Статик файллар
  let filePath = url === '/' ? '/index.html' : url;
  filePath = path.join(PUBLIC_DIR, filePath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end('Топилмади');
    }
    const ext = path.extname(filePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(content);
  });
});

server.listen(PORT, () => {
  console.log('');
  console.log('✅ Сервер ишга тушди!');
  console.log('   Шу компьютерда:      http://localhost:' + PORT);
  console.log('   Локал тармоқдан:     http://<компьютер-IP>:' + PORT + '  (ipconfig/ifconfig билан IP ни билиб олинг)');
  console.log('   Маълумот файли:      ' + DATA_FILE);
  console.log('');
});
