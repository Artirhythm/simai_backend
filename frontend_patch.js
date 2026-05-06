// ============================================================
//  このコードは ai_sim_chat.html の <script> 内の
//  callAPI 関数と sendMessage 内の一部を置き換えてください
// ============================================================

// ── バックエンドURL (デプロイ後は本番URLに変える) ──
const API_BASE = 'http://localhost:3001';  // 本番: 'https://your-server.com'

// ── Firebase Auth トークン取得 (firebase SDKが読み込まれている前提) ──
// ※ ai_sim_landing.html と同じFirebase初期化コードをこのページにも追加が必要
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';

async function getIdToken() {
  const auth = getAuth();
  const user = auth.currentUser;
  if (!user) throw new Error('ログインが必要です');
  return user.getIdToken();
}

// ── callAPI を本物のバックエンドに接続 ──
// (既存の callAPI 関数を丸ごとこれに置き換える)
async function* callAPI(messages, modelId, signal) {
  const token = await getIdToken();

  const res = await fetch(`${API_BASE}/api/chat`, {
    method:  'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body:   JSON.stringify({ messages, model: modelId }),
    signal,
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `サーバーエラー: ${res.status}`);
  }

  const reader  = res.body.getReader();
  const decoder = new TextDecoder();
  let   buf     = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop(); // 未完成行を次回に持ち越す

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      let parsed;
      try { parsed = JSON.parse(line.slice(6)); } catch { continue; }

      if (parsed.type === 'delta') {
        yield parsed.text;                   // ← 文字が来るたびにUIへ

      } else if (parsed.type === 'done') {
        // ── 会話終了: サーバーから実際のトークン数・コストを受け取る ──
        // sendMessage側で受け取れるよう特殊なyieldで渡す
        yield { __done: true, ...parsed };

      } else if (parsed.type === 'error') {
        throw new Error(parsed.message);
      }
    }
  }
}

// ── sendMessage 内のストリーミングループを以下に差し替え ──
// (既存の for await ループと finalizeブロックをこれに置き換える)
async function sendMessageLoop(generator, bubbleEl, msgEl, modelId) {
  let fullText     = '';
  let inputTokens  = 0;
  let outputTokens = 0;
  let costUSD      = 0;

  for await (const chunk of generator) {
    // 終了イベント (トークン数・コスト)
    if (chunk && typeof chunk === 'object' && chunk.__done) {
      inputTokens  = chunk.inputTokens;
      outputTokens = chunk.outputTokens;
      costUSD      = chunk.costUSD;
      break;
    }

    // テキストチャンク
    fullText += chunk;
    bubbleEl.innerHTML = renderMarkdown(fullText) + '<span class="cursor"></span>';
    scrollToBottom();
  }

  // ── 表示確定 ──
  bubbleEl.innerHTML = renderMarkdown(fullText);

  // ── サーバーからの実トークンでコスト表示 ──
  sessionCostUSD += costUSD;
  updateSessionCost();
  addCostTag(msgEl, costUSD, inputTokens, outputTokens);
  addMessageActions(msgEl, fullText, false);

  conversationHistory.push({
    role:    'assistant',
    content: fullText,
    model:   modelId,
    costUSD,
  });

  return fullText;
}
