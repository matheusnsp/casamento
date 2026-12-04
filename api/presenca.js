'use strict';

/*
 * POST /api/presenca — confirma presença de um convidado da lista e, se for, dos acompanhantes
 * escolhidos (também da lista). A planilha confere tudo de novo antes de gravar.
 * Depois do prazo (20/12/2026, 23h59 de Brasília) as confirmações são recusadas.
 * O recado tem formulário próprio (/api/recado); "mensagem" aqui só chega de página antiga em cache.
 */

const presenca = require('./_lib/presenca');
const u = require('./_lib/util');

const ID_OK = /^[A-Za-z0-9_-]{2,40}$/;
const MAX_ACOMPANHANTES = 6;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return u.metodoNaoPermitido(res, 'POST');
  if (!presenca.confirmacoesAbertas()) {
    return u.erro(res, 403, 'prazo_encerrado', 'As confirmações foram encerradas em 20 de dezembro. Se precisar mudar sua resposta, fale diretamente com os noivos.');
  }
  if (!presenca.configurado()) return u.erro(res, 503, 'indisponivel', 'A confirmação de presença está sendo ajustada. Tente de novo em alguns minutos.');
  if (!u.dentroDoLimite('presenca:' + u.ipDe(req), 15, 10 * 60 * 1000)) {
    return u.erro(res, 429, 'muitas_tentativas', 'Muitas tentativas seguidas. Espere alguns minutos e tente de novo.');
  }

  let b;
  try { b = await u.lerCorpo(req); } catch (e) { return u.erro(res, 400, 'corpo_invalido', 'Não foi possível ler os dados enviados.'); }
  if (!b || typeof b !== 'object' || Array.isArray(b)) return u.erro(res, 400, 'corpo_invalido', 'Não foi possível ler os dados enviados.');
  if (b.hp) return u.erro(res, 400, 'recusado', 'Não foi possível enviar a confirmação.');

  const convidado = String(b.convidado || '');
  const vai = b.vai === 'sim' ? 'sim' : b.vai === 'nao' ? 'nao' : null;
  const pedidos = Array.isArray(b.acompanhantes) ? b.acompanhantes.map(String) : [];
  const email = u.limparTexto(b.email, 160).toLowerCase();

  if (!ID_OK.test(convidado)) return u.erro(res, 400, 'dados_invalidos', 'Escolha seu nome na lista de convidados.', { campo: 'nome' });
  if (!vai) return u.erro(res, 400, 'dados_invalidos', 'Diga se vai comparecer.', { campo: 'vai' });
  if (email && !u.emailValido(email)) return u.erro(res, 400, 'dados_invalidos', 'Confira o e-mail.', { campo: 'email' });
  const acompanhantes = vai === 'sim' ? [...new Set(pedidos)].filter((id) => id !== convidado) : [];
  if (acompanhantes.length > MAX_ACOMPANHANTES || acompanhantes.some((id) => !ID_OK.test(id))) {
    return u.erro(res, 400, 'dados_invalidos', `Escolha até ${MAX_ACOMPANHANTES} acompanhantes da lista.`, { campo: 'acompanhantes' });
  }

  /*
   * A lista aqui é só uma conferência antecipada: a planilha confere tudo de novo antes de gravar.
   * Quando o Google está lento, esperar a lista e depois gravar estourava o tempo e o convidado via erro.
   * Então a lista tem pouco tempo; se não vier, a confirmação vai direto para a planilha.
   */
  let porId = null;
  try {
    porId = new Map((await presenca.lista(8000)).map((p) => [p.id, p]));
  } catch (e) {
    console.error(JSON.stringify({ evt: 'presenca_aviso', etapa: 'lista', motivo: e.codigo || e.message, seguiu: true }));
  }
  const principal = porId ? porId.get(convidado) : null;
  if (porId && !principal) return u.erro(res, 400, 'nao_convidado', 'Não encontramos esse nome na lista. Busque e escolha seu nome de novo.', { campo: 'nome' });
  if (porId && acompanhantes.some((id) => !porId.has(id))) {
    return u.erro(res, 400, 'nao_convidado', 'Algum acompanhante não está mais na lista. Remova e escolha de novo.', { campo: 'acompanhantes' });
  }

  let r;
  try {
    r = await presenca.confirmar({
      convidado,
      vai,
      acompanhantes,
      email,
      restricao: u.limparTexto(b.restricao, 200),
      mensagem: u.limparTexto(b.mensagem, 500),
    });
  } catch (e) {
    console.error(JSON.stringify({ evt: 'presenca_erro', etapa: 'gravar', motivo: e.codigo || e.message }));
    return u.erro(res, 502, 'instavel', 'Não conseguimos salvar sua confirmação. Tente de novo em instantes.');
  }
  if (!r.ok) {
    console.error(JSON.stringify({ evt: 'presenca_recusada', erro: r.erro, detalhe: r.detalhe }));
    if (r.erro === 'convidado_nao_encontrado' || r.erro === 'acompanhante_nao_encontrado') {
      return u.erro(res, 400, 'nao_convidado', 'A lista de convidados mudou. Busque os nomes de novo.', { campo: 'nome' });
    }
    return u.erro(res, 502, 'instavel', 'Não conseguimos salvar sua confirmação. Tente de novo em instantes.');
  }

  console.log(JSON.stringify({ evt: 'presenca', vai, acompanhantes: acompanhantes.length }));
  // Sem a lista (Google lento), a página completa os nomes com o que o convidado escolheu.
  return u.enviar(res, 200, {
    ok: true,
    vai,
    nome: principal ? principal.nome : '',
    acompanhantes: porId ? acompanhantes.map((id) => porId.get(id).nome) : [],
  });
};
