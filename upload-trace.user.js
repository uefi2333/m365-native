// ==UserScript==
// @name         M365 Upload Trace (local only)
// @namespace    m365-native
// @version      1.0.0
// @description  Capture upload request metadata locally; never exports tokens, cookies, or image data.
// @match        https://m365.cloud.microsoft/*
// @match        https://*.office.com/*
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  const KEY = '__m365_upload_trace__';
  let enabled = false;
  let rows = JSON.parse(sessionStorage.getItem(KEY) || '[]');

  const secret = /authorization|cookie|token|secret|api[-_]?key|set-cookie/i;
  const redactHeaders = h => {
    const out = {};
    try { for (const [k, v] of h.entries()) out[k] = secret.test(k) ? '[REDACTED]' : v; }
    catch { return {}; }
    return out;
  };
  const clip = (s, n=300) => String(s || '').slice(0, n).replace(/[\r\n]+/g, ' ');
  const add = row => {
    if (!enabled) return;
    rows.push({time:new Date().toISOString(), ...row});
    if (rows.length > 300) rows = rows.slice(-300);
    sessionStorage.setItem(KEY, JSON.stringify(rows));
    console.info('[m365-upload-trace]', rows.at(-1));
  };
  const bodyMeta = body => {
    if (!body) return {kind:'none'};
    if (body instanceof FormData) {
      const fields = [];
      for (const [k, v] of body.entries()) {
        if (v instanceof File) fields.push({name:k, kind:'file', type:v.type, size:v.size, filename:v.name});
        else fields.push({name:k, kind:'text', length:String(v).length, preview:/base64|token|secret/i.test(k)?'[REDACTED]':clip(v,80)});
      }
      return {kind:'FormData', fields};
    }
    if (typeof body === 'string') return {kind:'string', length:body.length, preview: /base64|access_token|authorization/i.test(body) ? '[REDACTED]' : clip(body)};
    if (body instanceof Blob) return {kind:'Blob', type:body.type, size:body.size};
    return {kind:Object.prototype.toString.call(body)};
  };

  const oldFetch = window.fetch;
  window.fetch = async function(input, init={}) {
    const url = typeof input === 'string' ? input : input?.url;
    const method = init.method || input?.method || 'GET';
    const started = performance.now();
    let res;
    try {
      res = await oldFetch.apply(this, arguments);
      const ct = res.headers.get('content-type') || '';
      let text = '';
      if (/json|text|javascript/i.test(ct)) { try { text = clip(await res.clone().text(), 500); } catch {} }
      add({transport:'fetch', method, url, status:res.status, durationMs:Math.round(performance.now()-started), requestHeaders:redactHeaders(new Headers(init.headers || {})), body:bodyMeta(init.body), responseHeaders:redactHeaders(res.headers), response:text});
      return res;
    } catch (e) {
      add({transport:'fetch', method, url, error:String(e), durationMs:Math.round(performance.now()-started), body:bodyMeta(init.body)});
      throw e;
    }
  };

  const X = XMLHttpRequest.prototype;
  const open = X.open, send = X.send, setHeader = X.setRequestHeader;
  X.open = function(method, url) { this.__mt = {method, url, headers:{}}; return open.apply(this, arguments); };
  X.setRequestHeader = function(k,v) { if (this.__mt) this.__mt.headers[k] = secret.test(k)?'[REDACTED]':v; return setHeader.apply(this, arguments); };
  X.send = function(body) {
    const meta = this.__mt || {method:'?',url:'?'}; const started=performance.now();
    this.addEventListener('loadend', () => add({transport:'xhr', method:meta.method, url:meta.url, status:this.status, durationMs:Math.round(performance.now()-started), requestHeaders:meta.headers, body:bodyMeta(body), responseHeaders:{}, response:clip(this.responseText,500)}));
    return send.apply(this, arguments);
  };

  const box = document.createElement('div');
  box.style='position:fixed;z-index:2147483647;right:12px;bottom:12px;background:#111;color:#fff;padding:8px;border-radius:8px;font:12px monospace;box-shadow:0 2px 10px #0008';
  box.innerHTML='<button id="mt-on">开始抓取</button> <button id="mt-off">停止</button> <button id="mt-export">导出 JSON</button> <span id="mt-count">0</span>';
  document.documentElement.appendChild(box);
  const count=()=>box.querySelector('#mt-count').textContent=rows.length;
  box.querySelector('#mt-on').onclick=()=>{enabled=true; alert('已开始。现在重新选图并发送一次。');};
  box.querySelector('#mt-off').onclick=()=>{enabled=false;};
  box.querySelector('#mt-export').onclick=()=>{const b=new Blob([JSON.stringify(rows,null,2)],{type:'application/json'}); const a=document.createElement('a'); a.href=URL.createObjectURL(b); a.download='m365-upload-trace.json'; a.click();};
  setInterval(count,500);
})();
