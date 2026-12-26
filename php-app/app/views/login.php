<?php
// Arabic or English: the visitor's choice, kept in a cookie the app reads too (lovable-v2/src/femini/i18n/index.ts).
$en = ($_COOKIE['femini_lang'] ?? '') === 'en';
$t = static fn (string $ar, string $enText): string => htmlspecialchars($en ? $enText : $ar, ENT_QUOTES);
?>
<!doctype html>
<html lang="<?= $en ? 'en' : 'ar' ?>" dir="<?= $en ? 'ltr' : 'rtl' ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Fémini Stock · <?= $t('تسجيل الدخول', 'Sign in') ?></title>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" href="/app/femini-icon.png">
<style>
  :root{--ink:#1f1738;--accent:#43316f;--bg:#f8f6fc;--line:#d9d2ea;--crit:#a3262c}
  @media (prefers-color-scheme:dark){:root{--ink:#efeaf8;--accent:#9b84d8;--bg:#17122b;--line:#3b3162;--crit:#ff8d92}}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI",Tahoma,sans-serif}
  main{width:min(380px,100% - 32px)}
  h1{font-size:26px;margin:0 0 4px;color:var(--accent);letter-spacing:.3px}
  p{margin:0 0 22px;opacity:.7}
  label{display:block;font-size:13px;margin:14px 0 6px;opacity:.85}
  input{width:100%;padding:13px 14px;border:1px solid var(--line);border-radius:12px;font-size:16px;background:transparent;color:inherit}
  input:focus{outline:2px solid var(--accent);outline-offset:1px}
  .keep{display:flex;gap:10px;align-items:center;margin:18px 0 0;font-size:14px;opacity:1;cursor:pointer}
  .keep input{width:18px;height:18px;margin:0;padding:0;flex:none;accent-color:var(--accent)}
  button{margin-top:20px;width:100%;padding:14px;border:0;border-radius:12px;background:var(--accent);color:#fff;font-size:16px;font-weight:600;cursor:pointer}
  button:disabled{opacity:.6}
  .lang{direction:rtl;display:flex;gap:4px;margin:26px auto 0;padding:4px;width:max-content;border:1px solid var(--line);border-radius:12px}
  .lang button{margin:0;width:auto;padding:7px 16px;border-radius:8px;font-size:13px;background:transparent;color:inherit;opacity:.7}
  .lang button[aria-pressed=true]{background:var(--accent);color:#fff;opacity:1}
  @view-transition{navigation:auto}
  #err{min-height:22px;margin-top:14px;color:var(--crit);font-size:14px}
</style>
</head>
<body>
<main>
  <h1>Fémini Stock</h1>
  <p><?= $t('سجّل دخولك عشان تكمّل شغل المخزن.', 'Sign in to continue your warehouse work.') ?></p>
  <form id="f" autocomplete="on">
    <label for="u"><?= $t('اسم المستخدم', 'Username') ?></label>
    <input id="u" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus style="direction:ltr;text-align:start">
    <label for="p"><?= $t('كلمة السر', 'Password') ?></label>
    <input id="p" name="password" type="password" autocomplete="current-password" required>
    <label class="keep" for="k"><input id="k" type="checkbox"><span><?= $t('افتكرني على الجهاز ده', 'Remember me on this device') ?></span></label>
    <button id="b" type="submit"><?= $t('دخول', 'Sign in') ?></button>
    <div id="err" role="alert"></div>
  </form>
  <div class="lang" role="group" aria-label="<?= $t('اللغة', 'Language') ?>">
    <button type="button" lang="ar" data-lang="ar" aria-pressed="<?= $en ? 'false' : 'true' ?>">العربية</button>
    <button type="button" lang="en" data-lang="en" aria-pressed="<?= $en ? 'true' : 'false' ?>">English</button>
  </div>
</main>
<script nonce="<?= htmlspecialchars($nonce, ENT_QUOTES) ?>">
var EN = <?= $en ? 'true' : 'false' ?>;
// what the server answers a failed sign-in with (Auth.php), in English
function say(m) {
  if (!EN) return m;
  var known = {
    'اسم المستخدم أو كلمة السر غلط.': 'Wrong username or password.',
    'محاولات كتير في نفس الوقت. جرّب بعد شوية.': 'Too many attempts at the same time. Try again in a while.'
  };
  var wait = /^محاولات كتير غلط[^0-9]*([0-9]+)/.exec(m);
  if (wait) return 'Too many wrong attempts. Try again in ' + wait[1] + (wait[1] === '1' ? ' minute.' : ' minutes.');
  return known[m] || 'Could not sign in.';
}
document.querySelectorAll('[data-lang]').forEach(function (x) {
  x.addEventListener('click', function () {
    if (x.getAttribute('aria-pressed') === 'true') return;
    document.cookie = 'femini_lang=' + x.dataset.lang + '; path=/; max-age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    location.reload();
  });
});
document.getElementById('f').addEventListener('submit', async function (e) {
  e.preventDefault();
  var b = document.getElementById('b'), err = document.getElementById('err');
  b.disabled = true; err.textContent = '';
  try {
    var res = await fetch('api/auth/login', {
      method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({username: document.getElementById('u').value, password: document.getElementById('p').value, remember: document.getElementById('k').checked})
    });
    var data = await res.json();
    if (res.ok) { location.reload(); return; }
    err.textContent = say(data.message || 'مقدرتش أسجّل الدخول.');
  } catch (x) {
    err.textContent = EN ? 'No connection to the server.' : 'مفيش اتصال بالسيرفر.';
  }
  b.disabled = false;
});
</script>
</body>
</html>
