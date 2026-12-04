/**
 * Confirmação de presença e recados — casamento Maria Eduarda & Bernardo
 *
 * O site chama este script por meio das funções da Vercel. O script:
 *  - devolve a lista de convidados da aba "Convidados" (só com a chave do site; a página nunca recebe a lista inteira);
 *  - grava cada confirmação: marca o convidado e os acompanhantes na aba "Convidados"
 *    e registra a resposta completa na aba "Respostas do site";
 *  - lê e grava o recado de cada convidado: um por pessoa, e mandar de novo substitui o anterior;
 *  - devolve os recados do mural do site (acao=recados): todas as mensagens da aba "Convidados",
 *    menos as que estiverem com "Não" na coluna "Mural".
 *
 * CONFIGURAÇÃO (uma vez)
 *  1. Configurações do projeto (ícone de engrenagem) → Propriedades do script → Adicionar propriedade:
 *       CHAVE_SITE = a mesma sequência que estiver em PRESENCA_CHAVE na Vercel
 *  2. Implantar → Gerenciar implantações → lápis (editar) → Versão: "Nova versão" → Implantar.
 *     Assim o endereço /exec continua o mesmo de hoje.
 *  3. Abra o endereço /exec no navegador. Tem que aparecer a versão abaixo (VERSAO),
 *     "chave_configurada": true e "planilha": "ok".
 *     Sempre que mudar este código, repita o passo 2: só salvar não muda o que está no ar.
 *
 * A aba "Convidados" precisa ter na linha 1 pelo menos as colunas "ID" e "Nome".
 * Para incluir alguém, basta uma linha nova com o Nome: o ID é preenchido sozinho.
 *
 * RECADOS E MURAL
 *  Cada convidado tem um recado, na coluna "Mensagem". No site, a pessoa escolhe o nome na lista e escreve;
 *  se voltar depois, vê o recado que deixou e pode editar. A coluna "Recado em" guarda quando foi escrito
 *  (o mural mostra os mais novos primeiro). Cada envio fica registrado na aba "Respostas do site",
 *  com o texto anterior na coluna "Recado anterior".
 *  Para esconder um recado do mural, escreva "Não" na coluna "Mural" da linha da pessoa (a coluna é criada sozinha).
 *  Apagar o "Não" mostra de novo. Se a pessoa editar o recado depois, o "Não" continua valendo.
 *  O site leva até uns 10 minutos para mostrar uma mudança feita aqui.
 *  Um recado escondido também não aparece para quem escolher o nome no formulário: a pessoa só fica sabendo
 *  que já tem um recado guardado, e pode escrever outro por cima.
 *
 * TEXTO DIGITADO NO SITE
 *  Recado, e-mail e restrição entram na planilha sempre como texto (com um apóstrofo invisível na frente).
 *  Assim "=..." nunca vira fórmula, e "50%" ou "20/01" não viram número nem data.
 *
 * VELOCIDADE (versão 2026-12-04.1)
 *  - Ler (lista, mural, recado de alguém) não espera mais na fila das gravações. Antes, toda leitura pegava a
 *    mesma trava das confirmações: com várias pessoas no site ao mesmo tempo, uma leitura podia esperar mais de
 *    20 segundos e o site desistia ("Não conseguimos falar com a lista de convidados agora").
 *  - A lista e o mural ficam guardados por 2 minutos no próprio Google (CacheService), então a planilha
 *    não é aberta de novo a cada visita. Toda confirmação ou recado gravado limpa essa memória na hora.
 *  - Só a fila das gravações usa a trava, e ela espera no máximo 15 s (o site espera 25 s pela resposta).
 */

var PLANILHA_ID = '1R_G6E5cUhnzodbx3dkB_N6vaxO60RGxXgKTn5obNe0c';
var ABA_CONVIDADOS = 'Convidados';
var ABA_RESPOSTAS = 'Respostas do site';
var COLUNAS = {
  id: 'ID', nome: 'Nome', lado: 'Lado', grupo: 'Grupo', crianca: 'Criança', obs: 'Observação',
  presenca: 'Presença', por: 'Respondido por', email: 'E-mail', restricao: 'Restrição alimentar',
  mensagem: 'Mensagem', mural: 'Mural', atualizado: 'Atualizado em', recadoEm: 'Recado em'
};
var MAX_ACOMPANHANTES = 6;
var MAX_RECADO = 500;   // caracteres por recado
var MAX_RECADOS = 1000; // trava de segurança: na prática, um recado por convidado
var VERSAO = '2026-12-04.1';

var CACHE_SEGUNDOS = 120;        // quanto tempo a lista e o mural ficam guardados
var CACHE_LISTA = 'lista-v1';
var CACHE_RECADOS = 'recados-v1';
var CACHE_MAX = 95000;           // o CacheService guarda até 100 KB por item

function planilha_() {
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(PLANILHA_ID);
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* Resposta já em texto (veio do cache): devolve sem montar o JSON de novo. */
function jsonTexto_(texto) {
  return ContentService.createTextOutput(texto).setMimeType(ContentService.MimeType.JSON);
}

/* Guarda uma resposta pronta por alguns minutos. Se não couber ou o Google recusar, só não guarda. */
function guardar_(chave, texto) {
  if (texto.length > CACHE_MAX) return;
  try { CacheService.getScriptCache().put(chave, texto, CACHE_SEGUNDOS); } catch (err) { /* sem cache, segue */ }
}

function lerGuardado_(chave) {
  try { return CacheService.getScriptCache().get(chave); } catch (err) { return null; }
}

/* Toda gravação limpa a lista e o mural guardados, para a próxima leitura ver a mudança. */
function esquecerGuardados_() {
  try { CacheService.getScriptCache().removeAll([CACHE_LISTA, CACHE_RECADOS]); } catch (err) { /* expira sozinho */ }
}

/* Espaço, quebra de linha ou aspas sobrando nas pontas (comum ao copiar e colar) não contam. */
function limparChave_(v) {
  return String(v == null ? '' : v).replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '');
}

function chaveSalva_() {
  return limparChave_(PropertiesService.getScriptProperties().getProperty('CHAVE_SITE'));
}

function chaveOk_(chave) {
  var certa = chaveSalva_();
  return !!certa && limparChave_(chave) === certa;
}

function texto_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

/*
 * Texto livre (recado, e-mail, restrição): o apóstrofo da frente faz a planilha guardar exatamente o que foi
 * digitado, sem virar fórmula, número ou data. Ele não aparece na célula nem volta na leitura.
 */
function comoTexto_(v) {
  return typeof v === 'string' && v !== '' ? "'" + v : v;
}

/* Lê (ou recebe do site) um texto livre. Um apóstrofo sobrando na frente sai, para a leitura nunca mostrar a marca. */
function textoLivre_(v, max) {
  return texto_(texto_(v, max + 1).replace(/^'/, ''), max);
}

function dataValida_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()) ? v : null;
}

/* Posição (0-based) de cada coluna conhecida pelo nome do cabeçalho; -1 se não existir. */
function colunas_(aba) {
  var ultima = Math.max(aba.getLastColumn(), 1);
  var cab = aba.getRange(1, 1, 1, ultima).getValues()[0].map(function (c) { return String(c).trim(); });
  var idx = {};
  Object.keys(COLUNAS).forEach(function (k) { idx[k] = cab.indexOf(COLUNAS[k]); });
  return idx;
}

/*
 * Cria uma coluna conhecida (ex.: "Mural", "Recado em") no fim da aba se ela ainda não existir.
 * Se a aba não tiver coluna sobrando (comum em aba importada), insere uma antes de escrever.
 */
function garantirColuna_(aba, col, chave) {
  if (col[chave] >= 0) return;
  var nova = aba.getLastColumn() + 1;
  if (nova > aba.getMaxColumns()) aba.insertColumnAfter(aba.getMaxColumns());
  aba.getRange(1, nova).setValue(COLUNAS[chave]).setFontWeight('bold');
  col[chave] = nova - 1;
}

/*
 * Lê a aba Convidados. Com preencherIds, grava um ID novo em quem estiver sem (ou com ID repetido).
 * Sem preencherIds, quem está sem ID fica de fora e "faltamIds" avisa que vale a pena preencher.
 */
function lerConvidados_(preencherIds) {
  var aba = planilha_().getSheetByName(ABA_CONVIDADOS);
  if (!aba) throw new Error('Aba "' + ABA_CONVIDADOS + '" não encontrada');
  var col = colunas_(aba);
  if (col.id < 0 || col.nome < 0) throw new Error('A aba "' + ABA_CONVIDADOS + '" precisa das colunas ID e Nome');
  var total = aba.getLastRow() - 1;
  var linhas = total > 0 ? aba.getRange(2, 1, total, aba.getLastColumn()).getValues() : [];
  var lista = [];
  var usados = {};
  var faltamIds = false;
  linhas.forEach(function (l, i) {
    var nome = texto_(l[col.nome], 120);
    if (!nome) return;
    var id = texto_(l[col.id], 40);
    if (id && usados[id]) id = ''; // ID repetido: gera outro
    if (!id && preencherIds) {
      id = 'c' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
      aba.getRange(i + 2, col.id + 1).setValue(id);
    }
    if (!id) { faltamIds = true; return; }
    usados[id] = true;
    lista.push({
      id: id,
      nome: nome,
      linha: i + 2,
      crianca: col.crianca >= 0 && /^s/i.test(String(l[col.crianca]))
    });
  });
  return { aba: aba, col: col, lista: lista, faltamIds: faltamIds };
}

function acharConvidado_(dados, id) {
  var alvo = String(id == null ? '' : id);
  for (var i = 0; i < dados.lista.length; i++) if (dados.lista[i].id === alvo) return dados.lista[i];
  return null;
}

function abaRespostas_() {
  var ss = planilha_();
  var aba = ss.getSheetByName(ABA_RESPOSTAS);
  if (!aba) {
    aba = ss.insertSheet(ABA_RESPOSTAS);
    aba.appendRow(['Data', 'Convidado', 'Vai?', 'Acompanhantes', 'E-mail', 'Restrição alimentar', 'Mensagem', 'Origem']);
    aba.setFrozenRows(1);
    aba.getRange(1, 1, 1, 8).setFontWeight('bold');
  }
  return aba;
}

/* Registra uma linha na aba "Respostas do site" (todo texto entra como texto). Linha de recado leva o texto anterior na 9ª coluna. */
function registrar_(linha) {
  var aba = abaRespostas_();
  if (linha.length > 8) {
    if (aba.getMaxColumns() < 9) aba.insertColumnAfter(aba.getMaxColumns());
    if (!String(aba.getRange(1, 9).getValue()).trim()) aba.getRange(1, 9).setValue('Recado anterior').setFontWeight('bold');
  }
  aba.appendRow(linha.map(comoTexto_));
}

/*
 * Recado atual de um convidado (o que está na coluna "Mensagem").
 * Célula com fórmula não é recado (o site nunca grava fórmula): conta como vazia, para não mostrar o resultado.
 */
function recadoDe_(dados, pessoa) {
  var linha = dados.aba.getRange(pessoa.linha, 1, 1, dados.aba.getLastColumn()).getValues()[0];
  var formula = dados.col.mensagem >= 0 && !!dados.aba.getRange(pessoa.linha, dados.col.mensagem + 1).getFormula();
  return {
    convidado: pessoa.nome,
    mensagem: dados.col.mensagem >= 0 && !formula ? textoLivre_(linha[dados.col.mensagem], MAX_RECADO) : '',
    oculto: dados.col.mural >= 0 && /^n/i.test(String(linha[dados.col.mural]).trim())
  };
}

/* Grava (ou substitui) o recado de um convidado. Texto vazio apaga. */
function salvarRecado_(b) {
  var dados = lerConvidados_(false);
  var pessoa = acharConvidado_(dados, b.convidado);
  if (!pessoa) return { ok: false, erro: 'convidado_nao_encontrado' };
  garantirColuna_(dados.aba, dados.col, 'mensagem');
  garantirColuna_(dados.aba, dados.col, 'recadoEm');
  var antes = recadoDe_(dados, pessoa);
  var mensagem = textoLivre_(b.mensagem, MAX_RECADO);
  if (mensagem !== antes.mensagem) {
    var agora = new Date();
    dados.aba.getRange(pessoa.linha, dados.col.mensagem + 1).setValue(comoTexto_(mensagem));
    dados.aba.getRange(pessoa.linha, dados.col.recadoEm + 1).setValue(mensagem ? agora : '');
    var tipo = !antes.mensagem ? 'recado novo' : !mensagem ? 'recado apagado' : 'recado editado';
    registrar_([agora, pessoa.nome, '', '', '', '', mensagem, tipo, antes.mensagem]);
  }
  return { ok: true, recado: { convidado: pessoa.nome, mensagem: mensagem, oculto: antes.oculto } };
}

/* Recados do mural: toda mensagem da aba "Convidados", menos as com "Não" na coluna "Mural". Mais novo primeiro. */
function recados_() {
  var aba = planilha_().getSheetByName(ABA_CONVIDADOS);
  if (!aba) throw new Error('Aba "' + ABA_CONVIDADOS + '" não encontrada');
  var col = colunas_(aba);
  if (col.nome < 0 || col.mensagem < 0) return [];
  // criar a coluna Mural é gravar: só nessa vez (a primeira) entra na fila das gravações
  if (col.mural < 0) {
    try { comTrava_(function () { garantirColuna_(aba, colunas_(aba), 'mural'); }); } catch (err) { /* sem a coluna, o mural mostra tudo */ }
    col = colunas_(aba);
  }
  var total = aba.getLastRow() - 1;
  if (total <= 0) return [];
  var linhas = aba.getRange(2, 1, total, aba.getLastColumn()).getValues();
  var formulas = aba.getRange(2, col.mensagem + 1, total, 1).getFormulas(); // fórmula não é recado: fica fora do site
  var lista = [];
  linhas.forEach(function (l, i) {
    if (formulas[i][0]) return;
    var nome = texto_(l[col.nome], 120);
    var mensagem = textoLivre_(l[col.mensagem], MAX_RECADO);
    if (!nome || !mensagem) return;
    if (col.mural >= 0 && /^n/i.test(String(l[col.mural]).trim())) return;
    // quando o recado foi escrito; recado antigo (da confirmação) usa a data da resposta
    var quando = dataValida_(col.recadoEm >= 0 ? l[col.recadoEm] : '') || dataValida_(col.atualizado >= 0 ? l[col.atualizado] : '');
    lista.push({ nome: nome, mensagem: mensagem, em: quando ? quando.toISOString() : '' });
  });
  lista.sort(function (a, b) { return a.em < b.em ? 1 : a.em > b.em ? -1 : 0; });
  return lista.slice(0, MAX_RECADOS);
}

/* Fila das gravações: uma de cada vez. Espera no máximo 15 s, porque o site desiste em 25 s. */
function comTrava_(fn) {
  var trava = LockService.getScriptLock();
  trava.waitLock(15000);
  try { return fn(); } finally { trava.releaseLock(); }
}

/*
 * Abrir o endereço /exec no navegador mostra a situação, sem nenhum nome de convidado:
 * versão no ar, se a CHAVE_SITE está salva e se a aba "Convidados" foi encontrada.
 */
function estado_() {
  var r = { ok: true, servico: 'presenca', versao: VERSAO, chave_configurada: !!chaveSalva_() };
  try {
    var aba = planilha_().getSheetByName(ABA_CONVIDADOS);
    if (!aba) {
      r.planilha = 'aba "' + ABA_CONVIDADOS + '" não encontrada';
    } else {
      var col = colunas_(aba);
      r.planilha = col.id < 0 || col.nome < 0 ? 'faltam as colunas ID e Nome' : 'ok';
    }
  } catch (err) {
    r.planilha = 'erro: ' + String(err.message || err).slice(0, 160);
  }
  return r;
}

/* Lista para o site. Lê sem trava; só entra na fila se alguém novo estiver sem ID (aí grava os IDs). */
function respostaLista_() {
  var guardado = lerGuardado_(CACHE_LISTA);
  if (guardado) return guardado;
  var dados = lerConvidados_(false);
  if (dados.faltamIds) dados = comTrava_(function () { return lerConvidados_(true); });
  var texto = JSON.stringify({
    ok: true,
    convidados: dados.lista.map(function (x) { return { id: x.id, nome: x.nome, crianca: x.crianca }; })
  });
  guardar_(CACHE_LISTA, texto);
  return texto;
}

function respostaRecados_() {
  var guardado = lerGuardado_(CACHE_RECADOS);
  if (guardado) return guardado;
  var texto = JSON.stringify({ ok: true, recados: recados_() });
  guardar_(CACHE_RECADOS, texto);
  return texto;
}

/*
 * GET ?acao=lista&chave=...                  → { ok, convidados: [{ id, nome, crianca }] }
 * GET ?acao=recados&chave=...                → { ok, recados: [{ nome, mensagem, em }] }
 * GET ?acao=recado&convidado=ID&chave=...    → { ok, recado: { convidado, mensagem, oculto } }
 *     (recado escondido pelo casal: mensagem vazia e oculto: true — o texto não sai da planilha)
 * Leituras não usam a trava: não esperam as gravações terminarem.
 */
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.acao !== 'lista' && p.acao !== 'recados' && p.acao !== 'recado') return json_(estado_());
  if (!chaveOk_(p.chave)) return json_({ ok: false, erro: 'chave' });
  try {
    if (p.acao === 'lista') return jsonTexto_(respostaLista_());
    if (p.acao === 'recados') return jsonTexto_(respostaRecados_());
    var d = lerConvidados_(false);
    var pessoa = acharConvidado_(d, p.convidado);
    if (!pessoa) return json_({ ok: false, erro: 'convidado_nao_encontrado' });
    var atual = recadoDe_(d, pessoa);
    if (atual.oculto && atual.mensagem) atual.mensagem = ''; // escondido: quem escolher o nome não lê o texto
    else atual.oculto = false;
    return json_({ ok: true, recado: atual });
  } catch (err) {
    return json_({ ok: false, erro: 'planilha', detalhe: String(err.message || err) });
  }
}

/*
 * POST { chave, acao: 'confirmar', convidado, vai: 'sim'|'nao', acompanhantes: [ids], email, restricao }
 * POST { chave, acao: 'recado', convidado, mensagem }   (mensagem vazia apaga o recado)
 */
function doPost(e) {
  var b;
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_({ ok: false, erro: 'json' }); }

  try {
    return comTrava_(function () {
      if (b.acao === 'recado') {
        if (!chaveOk_(b.chave)) return json_({ ok: false, erro: 'chave' });
        var salvo = salvarRecado_(b);
        if (salvo.ok) esquecerGuardados_();
        return json_(salvo);
      }
      // Formato antigo do site (antes da lista): só registra, para nada se perder durante a troca.
      if (b.acao !== 'confirmar') {
        registrar_([new Date(), texto_(b.nome, 120), texto_(b.vai, 10), texto_(b.acompanhantes, 200),
          textoLivre_(b.email, 160), textoLivre_(b.restricao, 200), textoLivre_(b.mensagem, 500), 'formulário antigo']);
        return json_({ ok: true, legado: true });
      }
      if (!chaveOk_(b.chave)) return json_({ ok: false, erro: 'chave' });

      var dados = lerConvidados_(false);
      var porId = {};
      dados.lista.forEach(function (x) { porId[x.id] = x; });

      var principal = porId[String(b.convidado || '')];
      if (!principal) return json_({ ok: false, erro: 'convidado_nao_encontrado' });

      var vai = b.vai === 'sim';
      var pedidos = Array.isArray(b.acompanhantes) ? b.acompanhantes.map(String) : [];
      var vistos = {};
      vistos[principal.id] = true;
      var acompanhantes = [];
      if (vai) {
        for (var i = 0; i < pedidos.length; i++) {
          if (vistos[pedidos[i]]) continue;
          var x = porId[pedidos[i]];
          if (!x) return json_({ ok: false, erro: 'acompanhante_nao_encontrado' });
          vistos[x.id] = true;
          acompanhantes.push(x);
        }
        if (acompanhantes.length > MAX_ACOMPANHANTES) return json_({ ok: false, erro: 'acompanhantes_demais' });
      }

      var agora = new Date();
      var email = textoLivre_(b.email, 160), restricao = textoLivre_(b.restricao, 200), mensagem = textoLivre_(b.mensagem, MAX_RECADO);
      // O recado agora tem formulário próprio. Confirmar sem mensagem não mexe no recado que a pessoa já deixou;
      // uma página antiga (ainda no cache de alguém) que mande mensagem continua gravando como antes.
      if (mensagem) garantirColuna_(dados.aba, dados.col, 'recadoEm');
      var marcar = function (pessoa, presenca, completo) {
        var definir = function (k, v) { if (dados.col[k] >= 0) dados.aba.getRange(pessoa.linha, dados.col[k] + 1).setValue(v); };
        definir('presenca', presenca);
        definir('por', principal.nome);
        definir('atualizado', agora);
        if (completo) {
          definir('email', comoTexto_(email));
          definir('restricao', comoTexto_(restricao));
          if (mensagem) { definir('mensagem', comoTexto_(mensagem)); definir('recadoEm', agora); }
        }
      };
      marcar(principal, vai ? 'Sim' : 'Não', true);
      acompanhantes.forEach(function (p) { marcar(p, 'Sim', false); });

      registrar_([agora, principal.nome, vai ? 'Sim' : 'Não',
        acompanhantes.map(function (p) { return p.nome; }).join(', '), email, restricao, mensagem, 'site']);
      esquecerGuardados_();

      return json_({ ok: true, convidado: principal.nome, acompanhantes: acompanhantes.map(function (p) { return p.nome; }) });
    });
  } catch (err) {
    return json_({ ok: false, erro: 'planilha', detalhe: String(err.message || err) });
  }
}
