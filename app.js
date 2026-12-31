/* G/inga (antigo ShapeUp) — app pessoal de saúde, by G./LAB.
 *
 * Duas formas de entrar:
 *  - Google: os dados ficam numa planilha "Ginga - dados" (ou "Shape - dados", de quem já usava) no Google Drive da pessoa.
 *    Permissão pedida: só drive.file = o app só enxerga os arquivos que ele mesmo criou.
 *  - Sem conta (neste aparelho): nome + PIN; os dados ficam só no navegador do aparelho,
 *    com backup/restauração por arquivo .json.
 * Não existe servidor nosso: o navegador conversa direto com o Google (ou com ninguém, no modo sem conta).
 *
 * Funciona sem internet: tudo é salvo primeiro no aparelho (fila de pendências)
 * e enviado para a planilha quando houver conexão.
 *
 * Primeiro acesso: tela de boas-vindas (escolhe os acompanhamentos e preenche o perfil).
 * As escolhas ficam na aba Preferencias (chave/valor; vale a linha mais recente de cada chave).
 *
 * Para criar um módulo novo (dieta, suplementação...): adicione a aba em TABELAS (e em CHAVES),
 * e o app cria a aba nas planilhas que já existem na próxima sincronização.
 */
(function () {
  'use strict';

  // app travado sem zoom (o iOS ignora user-scalable=no no Safari, então bloqueia o gesto de pinça aqui)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
  document.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || (e.scale !== undefined && e.scale !== 1)) e.preventDefault(); }, { passive: false });

  // ---------- Estrutura da planilha ----------
  const NOME_PLANILHA = 'Ginga - dados';
  const NOME_PLANILHA_ANTIGA = 'Shape - dados'; // quem já usava continua na mesma planilha
  const TABELAS = {
    Agua:    ['id', 'dia', 'quantidade_ml', 'registrado_em'],
    Metas:   ['id', 'modulo', 'tipo', 'valor', 'unidade', 'valida_desde', 'registrado_em'],
    // cada linha = uma atualização do perfil (histórico). imc e % são calculados pelo app e gravados junto.
    Perfil:  ['id', 'idade', 'peso_kg', 'altura_cm', 'tempo_treino', 'condicionamento', 'objetivo', 'registrado_em',
      'massa_gorda_kg', 'massa_magra_kg', 'imc', 'pct_gordura', 'pct_massa_magra', 'sexo'],
    // tipo = musculacao | cardio (usado na meta de água); atividade = nome escolhido (Corrida, Musculação…)
    Treinos: ['id', 'dia', 'tipo', 'minutos', 'registrado_em', 'treino_id', 'atividade', 'hora', 'local',
      'kcal_ativas', 'kcal_totais', 'distancia_km', 'fc_media', 'esforco', 'obs', 'kcal_estimada'],
    // treinos que a pessoa repete sempre, para registrar com um toque
    'Meus Treinos':    ['id', 'nome', 'atividade', 'minutos', 'local', 'obs', 'registrado_em'],
    // Cadastros (a pessoa monta uma vez e usa no dia a dia)
    // mesmas colunas da versão com exercícios (V3), para continuar lendo as planilhas antigas
    // favorito = 'sim' quando a pessoa marcou a estrela
    'Cad Exercicios':  ['id', 'nome', 'grupo', 'obs', 'registrado_em', 'variacao', 'pegada', 'equipamento', 'nivel', 'categoria', 'favorito'],
    // valores nutricionais para porcao_g gramas (o app mostra por grama); porcao = texto livre das versões antigas
    'Cad Alimentos':   ['id', 'nome', 'porcao', 'kcal', 'proteina_g', 'carbo_g', 'gordura_g', 'registrado_em',
      'acucar_g', 'fibra_g', 'porcao_g', 'grupo', 'fonte', 'acucar_add_g'],
    // dose = texto livre das versões antigas; mg_unidade = mg por cápsula/comprimido
    'Cad Suplementos': ['id', 'nome', 'dose', 'horario', 'obs', 'registrado_em', 'forma', 'mg_unidade', 'unidades_dose'],
    // exercícios de um treino registrado (Treinos) ou de um treino salvo (Meus Treinos): treino_id = id do "pai"
    // tipo_serie = aquecimento | trabalho (vazio = trabalho, linhas antigas). Um exercício pode ter várias linhas seguidas
    // (ex.: 1×15 de aquecimento e 3×10 de trabalho), cada uma com séries, repetições e carga.
    'Treino Exercicios': ['id', 'treino_id', 'ordem', 'exercicio_id', 'exercicio', 'grupo', 'series', 'repeticoes', 'carga_kg', 'registrado_em', 'tipo_serie'],
    // cada linha = um alimento comido numa refeição; os nutrientes ficam gravados (mudar o cadastro depois não muda o passado)
    Refeicoes: ['id', 'dia', 'refeicao', 'alimento_id', 'alimento', 'gramas', 'kcal', 'proteina_g', 'carbo_g', 'acucar_g', 'gordura_g', 'fibra_g', 'registrado_em', 'acucar_add_g'],
    // cada linha = uma dose tomada
    'Suplementos Dia': ['id', 'dia', 'horario', 'suplemento_id', 'suplemento', 'unidades', 'mg', 'registrado_em'],
    // estoque de suplementos: tipo = adicionar (comprei mais) | definir (corrigi o total). unidade = g (pó) ou un (cápsulas, doses…)
    // o que está no estoque = último "definir" + o que foi adicionado depois − as doses tomadas depois
    'Estoque Suplementos': ['id', 'suplemento_id', 'tipo', 'quantidade', 'unidade', 'registrado_em', 'obs'],
    // uma linha por noite; dia = dia em que a pessoa acordou. nota = 1 a 5 (Diário de Sono de Consenso); nota_relogio = 0 a 100
    Sono: ['id', 'dia', 'deitou', 'acordou', 'horas', 'nota', 'nota_relogio', 'despertares', 'obs', 'registrado_em'],
    // cada linha = uma ou mais bebidas iguais; etanol_g = ml × teor × 0,789; doses = etanol_g ÷ 10 (dose padrão do Brasil)
    Alcool: ['id', 'dia', 'hora', 'bebida', 'ml', 'teor_pct', 'etanol_g', 'doses', 'kcal', 'registrado_em', 'quantidade'],
    // escolhas da pessoa: módulos ligados, boas-vindas feita, contatos do relatório, metas
    Preferencias:      ['id', 'chave', 'valor', 'registrado_em'],
  };
  // nome da lista no aparelho para cada aba
  const CHAVES = {
    Agua: 'agua', Metas: 'metas', Perfil: 'perfil', Treinos: 'treinos',
    'Meus Treinos': 'meusTreinos', 'Cad Exercicios': 'cadExercicios', 'Cad Alimentos': 'cadAlimentos', 'Cad Suplementos': 'cadSuplementos',
    Preferencias: 'prefs', 'Treino Exercicios': 'treinoEx', Refeicoes: 'refeicoes', 'Suplementos Dia': 'supDia',
    'Estoque Suplementos': 'estoqueSup', Sono: 'sono', Alcool: 'alcool',
  };
  const NUMEROS = {
    Agua: ['quantidade_ml'], Metas: ['valor'], Perfil: ['idade', 'peso_kg', 'altura_cm', 'massa_gorda_kg', 'massa_magra_kg', 'imc', 'pct_gordura', 'pct_massa_magra'], Treinos: ['minutos', 'kcal_ativas', 'kcal_totais', 'distancia_km', 'fc_media', 'esforco'], 'Meus Treinos': ['minutos'],
    'Cad Alimentos': ['kcal', 'proteina_g', 'carbo_g', 'gordura_g', 'acucar_g', 'acucar_add_g', 'fibra_g', 'porcao_g'],
    'Cad Suplementos': ['mg_unidade', 'unidades_dose'],
    'Treino Exercicios': ['ordem', 'series', 'repeticoes', 'carga_kg'],
    Refeicoes: ['gramas', 'kcal', 'proteina_g', 'carbo_g', 'acucar_g', 'acucar_add_g', 'gordura_g', 'fibra_g'],
    'Suplementos Dia': ['unidades', 'mg'],
    'Estoque Suplementos': ['quantidade'],
    Sono: ['horas', 'nota', 'nota_relogio', 'despertares'],
    Alcool: ['ml', 'teor_pct', 'etanol_g', 'doses', 'kcal', 'quantidade'],
  };
  // Abas de leitura (fórmulas) para o painel. O app cria uma vez e não mexe mais.
  const ABAS_RESUMO = {
    'Resumo Agua': [['=QUERY(Agua!B:C, "select B, sum(C), count(C) where B is not null group by B order by B desc label B \'dia\', sum(C) \'total_ml\', count(C) \'vezes\'", 1)']],
  };
  const META_PADRAO_ML = 2500;

  const cfg = window.SHAPE_CONFIG || {};
  const temGoogle = !!cfg.googleClientId; // sem ID do Google, só existe a opção "sem conta"
  // Só o Drive, e só os arquivos criados pelo app. Sem openid/email: assim o Google mostra uma tela só
  // (a de permissão), em vez de "Fazer login com o Google" + permissão. O e-mail vem do próprio Drive.
  const ESCOPOS = 'https://www.googleapis.com/auth/drive.file';

  // ---------- Utilidades ----------
  const $ = (id) => document.getElementById(id);
  const dd = (n) => String(n).padStart(2, '0');
  const iso = (d) => d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate());
  const hoje = () => iso(new Date());
  const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const fmt = (n) => Math.round(Number(n)).toLocaleString('pt-BR') + ' ml';
  const litros = (n) => (Number(n) / 1000).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' L';
  const horaDe = (ts) => { const d = new Date(ts); return dd(d.getHours()) + ':' + dd(d.getMinutes()); };
  const diaDe = (ts) => iso(new Date(ts));
  const diaCurto = (dia) => { const [, m, d] = dia.split('-'); return d + '/' + m; };
  const NOMES_DIA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const semanaDe = (dia) => NOMES_DIA[new Date(dia + 'T12:00:00').getDay()];
  const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  const base = () => location.origin + location.pathname.replace(/index\.html$/, '');
  const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };

  const guardar = {
    ler(k, padrao) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : padrao; } catch (e) { return padrao; } },
    gravar(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; /* sem armazenamento */ } },
    apagar(k) { try { localStorage.removeItem(k); } catch (e) { /* */ } },
  };

  // aviso rápido (erros e dicas), logo acima do menu
  let avisoTimer;
  function avisar(txt) {
    const a = $('aviso'); a.textContent = txt; a.classList.add('ver');
    clearTimeout(avisoTimer); avisoTimer = setTimeout(() => a.classList.remove('ver'), 2600);
  }

  // ---------- Sessão: quem está usando e de que forma ----------
  // sessao = { modo: 'google' } | { modo: 'local', id }   (fica até a pessoa tocar em Sair)
  const CHAVE_TOKEN = 'shape-token';
  const CHAVE_CONTA = 'shape-conta';
  const CHAVE_LOCAIS = 'shape-locais'; // usuários sem conta deste aparelho: [{ id, nome, sal, pin }]
  let sessao = guardar.ler('shape-sessao', null);
  // quem já tinha entrado com o Google na versão anterior continua entrando direto
  if (!sessao && temGoogle && (guardar.ler(CHAVE_TOKEN, null) || guardar.ler(CHAVE_CONTA, null))) sessao = { modo: 'google' };
  const ehGoogle = () => !!(sessao && sessao.modo === 'google');
  const ehLocal = () => !!(sessao && sessao.modo === 'local');
  let locais = guardar.ler(CHAVE_LOCAIS, []);
  const usuarioLocal = () => (ehLocal() ? locais.find((u) => u.id === sessao.id) : null);
  function definirSessao(s) { sessao = s; if (s) guardar.gravar('shape-sessao', s); else guardar.apagar('shape-sessao'); }

  // ---------- Dados no aparelho (cópia + fila de pendências para o Drive) ----------
  // estado = { agua: [...], metas: [...], perfil: [...], treinos: [...], prefs: [...], fila: [{op:'add'|'del', tabela, item|id}] }
  // Google: 'shape-dados-v3'. Sem conta: 'shape-local-<id>' (um por usuário do aparelho).
  const chaveDados = () => (ehGoogle() ? 'shape-dados-v3' : ehLocal() ? 'shape-local-' + sessao.id : null);
  const estadoVazio = () => { const e = { fila: [] }; Object.values(CHAVES).forEach((k) => { e[k] = []; }); return e; };
  let estado = estadoVazio();
  function carregarEstado() {
    estado = Object.assign(estadoVazio(), chaveDados() ? guardar.ler(chaveDados(), {}) : {});
    estado.fila = estado.fila.filter((f) => TABELAS[f.tabela]); // abas que deixaram de existir
  }
  // espaço do navegador cheio (ele é dividido com os outros apps da família): avisa, uma vez por abertura, em vez de falhar calado
  let avisouEspaco = false;
  let naoCoube = false; // a última gravação no aparelho falhou
  const salvarEstado = () => {
    if (!chaveDados()) return;
    naoCoube = !guardar.gravar(chaveDados(), estado);
    if (!naoCoube || avisouEspaco) return;
    avisouEspaco = true;
    setTimeout(() => alert('O espaço deste navegador está cheio e o Ginga não conseguiu salvar no aparelho. ' +
      (ehGoogle() ? 'Mantenha o app aberto, com internet, até os registros subirem para o Drive.' : 'Faça um backup no Perfil antes de fechar o app.')), 0);
  };
  const listaDe = (tabela) => estado[CHAVES[tabela]];

  let emLote = false; // registrando muitos itens de uma vez: grava no aparelho só no fim
  function registrar(tabela, item) {
    listaDe(tabela).push(item);
    if (ehGoogle()) estado.fila.push({ op: 'add', tabela, item });
    if (!emLote) salvarEstado();
  }
  function emLoteDe(fn) { emLote = true; try { fn(); } finally { emLote = false; salvarEstado(); } }
  function remover(tabela, id) {
    estado[CHAVES[tabela]] = listaDe(tabela).filter((r) => r.id !== id);
    if (ehGoogle()) {
      const antes = estado.fila.length;
      // se ainda não saiu para a planilha, basta tirar da fila. Se já saiu (f.enviado), pode ter chegado lá: precisa do "apagar"
      estado.fila = estado.fila.filter((f) => !(f.op === 'add' && !f.enviado && f.item.id === id));
      if (estado.fila.length === antes) estado.fila.push({ op: 'del', tabela, id });
    }
    salvarEstado();
  }

  // troca vários itens (mesmo id) de uma vez: primeiro todos os "apagar", depois todos os "incluir",
  // para a planilha receber em poucas chamadas
  function substituirVarios(tabela, itens) {
    if (!itens.length) return;
    const ids = {}; itens.forEach((x) => { ids[x.id] = 1; });
    estado[CHAVES[tabela]] = listaDe(tabela).filter((r) => !ids[r.id]);
    if (ehGoogle()) {
      const naFila = {}; estado.fila.forEach((f) => { if (f.op === 'add' && !f.enviado && ids[f.item.id]) naFila[f.item.id] = 1; });
      estado.fila = estado.fila.filter((f) => !(f.op === 'add' && !f.enviado && ids[f.item.id]));
      itens.forEach((x) => { if (!naFila[x.id]) estado.fila.push({ op: 'del', tabela, id: x.id }); });
    }
    itens.forEach((x) => { listaDe(tabela).push(x); if (ehGoogle()) estado.fila.push({ op: 'add', tabela, item: x }); });
    salvarEstado();
  }

  // ---------- Preferências (aba Preferencias: vale a linha mais recente de cada chave) ----------
  function pref(chave, padrao) {
    const ps = estado.prefs.filter((x) => x.chave === chave).sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));
    return ps.length ? String(ps[ps.length - 1].valor) : padrao;
  }
  function definirPref(chave, valor) {
    estado.prefs.filter((x) => x.chave === chave).forEach((x) => remover('Preferencias', x.id));
    registrar('Preferencias', { id: novoId(), chave, valor: String(valor), registrado_em: new Date().toISOString() });
  }

  // ---------- Login com Google (redirecionamento, funciona no app da tela de início) ----------
  let token = guardar.ler(CHAVE_TOKEN, null);     // { valor, expira }
  let conta = guardar.ler(CHAVE_CONTA, null);     // { email }
  const tokenValido = () => token && token.expira > Date.now() + 60000;

  const temEscopo = (e) => !!(token && token.escopos && token.escopos.indexOf(e) >= 0);
  function irParaGoogle(silencioso) {
    const st = novoId();
    try { sessionStorage.setItem('shape-state', st); } catch (e) { /* */ }
    const p = new URLSearchParams({
      client_id: cfg.googleClientId,
      redirect_uri: base(),
      response_type: 'token',
      scope: ESCOPOS,
      state: st,
    });
    if (conta && conta.email) p.set('login_hint', conta.email);
    if (silencioso) p.set('prompt', 'none');
    else if (!conta) p.set('prompt', 'select_account'); // escolhe a conta; a permissão o Google só pede se ainda não foi dada
    location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + p.toString());
  }

  // Volta do Google: o token vem depois do "#" no endereço
  function lerRetornoDoGoogle() {
    if (!location.hash || location.hash.length < 2) return null;
    const h = new URLSearchParams(location.hash.slice(1));
    if (!h.has('access_token') && !h.has('error')) return null;
    history.replaceState(null, '', base());
    let esperado = null;
    try { esperado = sessionStorage.getItem('shape-state'); sessionStorage.removeItem('shape-state'); } catch (e) { /* */ }
    if (h.get('state') !== esperado) return { erro: 'state' };
    if (h.has('error')) return { erro: h.get('error') };
    if (!String(h.get('scope') || '').includes('drive.file')) return { erro: 'sem_drive' };
    token = { valor: h.get('access_token'), expira: Date.now() + Number(h.get('expires_in') || 3600) * 1000, escopos: h.get('scope') || '' };
    guardar.gravar(CHAVE_TOKEN, token);
    return { ok: true };
  }

  // Os apps da família usam o mesmo cadastro no Google: cancelar a permissão aqui derruba os outros também.
  // Então só cancela quando nenhum outro app está conectado neste navegador.
  const outroAppConectado = () => ['giro', 'guia', 'grifo'].some((a) => guardar.ler(a + '-token', null) || guardar.ler(a + '-conta', null));
  function revogarGoogle() {
    if (!token || outroAppConectado()) return;
    fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(token.valor), { method: 'POST' }).catch(() => {});
  }

  function sair() {
    if (ehGoogle()) {
      revogarGoogle();
      token = null; conta = null;
      [CHAVE_TOKEN, CHAVE_CONTA, chaveDados(), 'shape-planilha', 'shape-renovou', 'shape-sinc', 'shape-depois'].forEach(guardar.apagar);
    }
    // sem conta: os dados continuam no aparelho, só fecha a sessão
    const eraLocal = ehLocal();
    definirSessao(null);
    estado = estadoVazio();
    mostrar('login');
    if (eraLocal) abrirLoginLocal();
  }

  // ---------- Google Drive / Sheets ----------
  class ErroGoogle extends Error { constructor(status, msg) { super(msg); this.status = status; } }

  async function google(url, opcoes) {
    opcoes = opcoes || {};
    const r = await fetch(url, {
      method: opcoes.method || 'GET',
      headers: Object.assign({ Authorization: 'Bearer ' + token.valor }, opcoes.body ? { 'Content-Type': 'application/json' } : {}),
      body: opcoes.body ? JSON.stringify(opcoes.body) : undefined,
    });
    if (!r.ok) {
      let msg = r.status + '';
      try { const j = await r.json(); msg = (j.error && (j.error.message || j.error)) || msg; } catch (e) { /* */ }
      throw new ErroGoogle(r.status, msg);
    }
    return r.status === 204 ? null : r.json();
  }
  const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
  const DRIVE = 'https://www.googleapis.com/drive/v3/files';
  const faixa = (aba, resto) => encodeURIComponent("'" + aba + "'" + (resto || ''));

  let planilha = guardar.ler('shape-planilha', null); // { id, abas: {nome: sheetId} }

  async function achaOuCriaPlanilha() {
    if (planilha && planilha.id) {
      try { await carregaAbas(planilha.id); return; }
      catch (e) { if (e.status !== 404 && e.status !== 403) throw e; planilha = null; }
    }
    const q = "(name='" + NOME_PLANILHA + "' or name='" + NOME_PLANILHA_ANTIGA + "') and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";
    const r = await google(DRIVE + '?q=' + encodeURIComponent(q) + '&fields=files(id)&orderBy=createdTime&pageSize=1');
    if (r.files && r.files.length) { await carregaAbas(r.files[0].id); return; }

    const nova = await google(SHEETS, { method: 'POST', body: {
      properties: { title: NOME_PLANILHA, locale: 'pt_BR' },
      sheets: Object.keys(TABELAS).concat(Object.keys(ABAS_RESUMO)).map((t) => ({ properties: { title: t, gridProperties: { frozenRowCount: TABELAS[t] ? 1 : 0, columnCount: Math.max(26, (TABELAS[t] || []).length) } } })),
    } });
    await google(SHEETS + '/' + nova.spreadsheetId + '/values:batchUpdate', { method: 'POST', body: {
      valueInputOption: 'USER_ENTERED',
      data: Object.keys(TABELAS).map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] }))
        .concat(Object.keys(ABAS_RESUMO).map((t) => ({ range: "'" + t + "'!A1", values: ABAS_RESUMO[t] }))),
    } });
    await carregaAbas(nova.spreadsheetId);
  }

  async function carregaAbas(id) {
    const r = await google(SHEETS + '/' + id + '?fields=properties.title,sheets.properties(sheetId,title,gridProperties.columnCount)');
    const abas = {};
    r.sheets.forEach((s) => { abas[s.properties.title] = s.properties.sheetId; });
    // módulo novo no app? cria a aba que falta
    const faltando = Object.keys(TABELAS).filter((t) => !(t in abas));
    if (faltando.length) {
      const add = await google(SHEETS + '/' + id + ':batchUpdate', { method: 'POST', body: {
        requests: faltando.map((t) => ({ addSheet: { properties: { title: t, gridProperties: { frozenRowCount: 1, columnCount: Math.max(26, TABELAS[t].length) } } } })),
      } });
      add.replies.forEach((rep) => { abas[rep.addSheet.properties.title] = rep.addSheet.properties.sheetId; });
      await google(SHEETS + '/' + id + '/values:batchUpdate', { method: 'POST', body: {
        valueInputOption: 'RAW', data: faltando.map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
      } });
    }
    // aba nova do Google vem com 26 colunas (A a Z): abre espaço antes de escrever numa aba com mais colunas do que isso
    const estreitas = r.sheets.map((s) => s.properties).filter((p) => TABELAS[p.title] && p.gridProperties && p.gridProperties.columnCount < TABELAS[p.title].length);
    if (estreitas.length) {
      await google(SHEETS + '/' + id + ':batchUpdate', { method: 'POST', body: {
        requests: estreitas.map((p) => ({ appendDimension: { sheetId: p.sheetId, dimension: 'COLUMNS', length: TABELAS[p.title].length - p.gridProperties.columnCount } })),
      } });
    }
    // colunas novas em abas antigas: atualiza a linha de títulos (uma vez por versão do app)
    const versao = Object.keys(TABELAS).map((t) => t + ':' + TABELAS[t].length).join(',');
    if (!planilha || planilha.id !== id || planilha.cab !== versao) {
      const nomes = Object.keys(TABELAS).filter((t) => faltando.indexOf(t) < 0);
      const r1 = await google(SHEETS + '/' + id + '/values:batchGet?' + nomes.map((t) => 'ranges=' + faixa(t, '!1:1')).join('&'));
      const corrigir = nomes.filter((t, i) => ((r1.valueRanges[i].values || [[]])[0] || []).join('|') !== TABELAS[t].join('|'));
      if (corrigir.length) {
        await google(SHEETS + '/' + id + '/values:batchUpdate', { method: 'POST', body: {
          valueInputOption: 'RAW', data: corrigir.map((t) => ({ range: "'" + t + "'!A1", values: [TABELAS[t]] })),
        } });
      }
    }
    planilha = { id, abas, cab: versao, nome: (r.properties && r.properties.title) || NOME_PLANILHA };
    guardar.gravar('shape-planilha', planilha);
  }

  // letra da coluna: 1 = A, 26 = Z, 27 = AA
  const letraColuna = (n) => (n > 26 ? letraColuna(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
  const paraLinha = (tabela, item) => TABELAS[tabela].map((c) => (item[c] === undefined ? '' : item[c]));
  function deLinha(tabela, linha) {
    const o = {};
    TABELAS[tabela].forEach((c, i) => { o[c] = linha[i] === undefined ? '' : linha[i]; });
    // se alguém editou a planilha à mão, a data pode ter virado número de série
    ['dia', 'valida_desde'].forEach((c) => {
      if (typeof o[c] === 'number') o[c] = iso(new Date(Date.UTC(1899, 11, 30) + o[c] * 86400000 + 43200000));
    });
    (NUMEROS[tabela] || []).forEach((c) => { if (o[c] !== '') o[c] = Number(String(o[c]).replace(',', '.')) || 0; });
    return o;
  }

  // Envia a fila para a planilha. Registros seguidos da mesma aba vão juntos numa chamada só
  // (importante ao duplicar ou apagar um plano inteiro de treino).
  async function enviarFila() {
    while (estado.fila.length) {
      const f = estado.fila[0];
      let n = 1;
      while (n < estado.fila.length && n < 300 && estado.fila[n].op === f.op && estado.fila[n].tabela === f.tabela) n++;
      const lote = estado.fila.slice(0, n);
      const lerIds = async () => ((await google(SHEETS + '/' + planilha.id + '/values/' + faixa(f.tabela, '!A:A'))).values || []).map((l) => l[0]);
      if (f.op === 'add') {
        // já tentou enviar antes e ficou sem resposta? A linha pode ter chegado: confere para não gravar duas vezes
        let novos = lote;
        if (lote.some((x) => x.enviado)) { const ids = await lerIds(); novos = lote.filter((x) => !x.enviado || ids.indexOf(x.item.id) < 0); }
        // a conferência levou um tempo: o que a pessoa desfez nesse meio-tempo não sobe
        novos = novos.filter((x) => estado.fila.indexOf(x) >= 0);
        if (novos.length) {
          novos.forEach((x) => { x.enviado = true; });
          salvarEstado();
          await google(SHEETS + '/' + planilha.id + '/values/' + faixa(f.tabela, '!A1') + ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS',
            { method: 'POST', body: { values: novos.map((x) => paraLinha(x.tabela, x.item)) } });
        }
      } else {
        // apaga todas as linhas com o id (uma falha antiga de conexão pode ter deixado cópias)
        const apagar = {}; lote.forEach((x) => { apagar[x.id] = 1; });
        const linhas = (await lerIds()).map((id, i) => (i > 0 && apagar[id] ? i : 0)).filter(Boolean).reverse(); // de baixo para cima
        if (linhas.length) {
          await google(SHEETS + '/' + planilha.id + ':batchUpdate', { method: 'POST', body: {
            requests: linhas.map((i) => ({ deleteDimension: { range: { sheetId: planilha.abas[f.tabela], dimension: 'ROWS', startIndex: i, endIndex: i + 1 } } })),
          } });
        }
      }
      // tira da fila exatamente o que foi enviado: a pessoa pode ter mexido na fila durante o envio
      estado.fila = estado.fila.filter((x) => lote.indexOf(x) < 0);
      salvarEstado();
    }
  }

  async function baixarTudo() {
    const nomes = Object.keys(TABELAS);
    const r = await google(SHEETS + '/' + planilha.id + '/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&' +
      nomes.map((t) => 'ranges=' + faixa(t, '!A2:' + letraColuna(TABELAS[t].length))).join('&'));
    const dados = {};
    nomes.forEach((t, i) => { dados[t] = (r.valueRanges[i].values || []).filter((l) => l[0]).map((l) => deLinha(t, l)); });
    // reaplica o que foi registrado enquanto baixava (ainda na fila)
    estado.fila.forEach((f) => {
      if (!dados[f.tabela]) return;
      if (f.op === 'add') dados[f.tabela].push(f.item);
      else dados[f.tabela] = dados[f.tabela].filter((x) => x.id !== f.id);
    });
    // mesmo id repetido (ex.: dois aparelhos criaram o mesmo cadastro pronto): fica só o último
    nomes.forEach((t) => {
      const vistos = {}; dados[t].forEach((x, k) => { vistos[x.id] = k; });
      estado[CHAVES[t]] = dados[t].filter((x, k) => vistos[x.id] === k);
    });
    salvarEstado();
  }

  // ---------- Sincronização ----------
  let sincronizando = false;
  let editando = false;      // a pessoa digitou algo que ainda não salvou
  let renovarDepois = false; // o acesso venceu com um formulário em uso
  ['input', 'change'].forEach((ev) => document.addEventListener(ev, () => { editando = true; }));
  function terminouEdicao() {
    editando = false;
    if (renovarDepois) { renovarDepois = false; setTimeout(sincronizar, 0); }
  }
  let ultimoErro = '';
  async function sincronizar() {
    if (!ehGoogle() || sincronizando) return;
    if (!navigator.onLine) { atualizarStatus(); return; }
    if (!tokenValido()) {
      // renovar sai desta página: com um formulário em uso, espera a pessoa salvar ou fechar, para não perder o que foi digitado
      if (editando || !$('folha').classList.contains('escondido')) { renovarDepois = true; return; }
      // renova o acesso sem perguntar nada (no máximo uma vez a cada 2 minutos)
      const ult = Number(guardar.ler('shape-renovou', 0));
      if (Date.now() - ult > 120000) { guardar.gravar('shape-renovou', Date.now()); irParaGoogle(true); }
      else { ultimoErro = 'Toque em "Sincronizar" para entrar de novo no Google.'; atualizarStatus(); }
      return;
    }
    sincronizando = true; atualizarStatus();
    try {
      if (!conta || !conta.email) {
        // e-mail e nome vêm do próprio Drive (não precisa pedir a permissão de e-mail ao Google)
        const u = await google('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)');
        conta = { email: u.user.emailAddress, nome: u.user.displayName || '' }; guardar.gravar(CHAVE_CONTA, conta);
      }
      await achaOuCriaPlanilha();
      await enviarFila();
      await baixarTudo();
      continuarMigracao(); // veio do modo sem conta: junta os dados do aparelho aos do Drive
      semearCadastros();
      ligarModulosNovos(); // primeira vez desta conta: alimentos e suplementos prontos (sobem na próxima volta)
      ultimoErro = '';
      guardar.gravar('shape-sinc', Date.now());
    } catch (e) {
      if (e.status === 401) { token = null; guardar.apagar(CHAVE_TOKEN); }
      ultimoErro = e.status === 403 ? 'O Google recusou o acesso à planilha.' : 'Não consegui sincronizar agora. Tento de novo depois.';
      console.error(e);
    } finally {
      sincronizando = false;
      concluirMigracao();
      desenhar(); atualizarStatus();
      if (!ultimoErro && estado.fila.length) setTimeout(sincronizar, 500);
    }
  }

  // ---------- Linha de status embaixo dos ícones do menu ----------
  // Só aparece quando a pessoa altera algum valor ("✓ Salvo no seu Google Drive" / "✓ Salvo neste aparelho") e some sozinha.
  // Fica parada apenas quando há um problema (sem internet com registros esperando, erro do Google).
  let salvoTxt = '';        // o que foi feito ("+200 ml", "Treino registrado"…)
  let mostrandoSalvo = false;
  let salvoTimer = null;
  function salvou(txt) {
    terminouEdicao();
    salvoTxt = txt || ''; mostrandoSalvo = true;
    clearTimeout(salvoTimer); salvoTimer = null;
    if (!ehGoogle()) salvoTimer = setTimeout(esconderSalvo, 3200);
    desenhar(); atualizarStatus(); sincronizar();
  }
  function esconderSalvo() { mostrandoSalvo = false; salvoTimer = null; atualizarStatus(); }

  function atualizarStatus() {
    const st = $('menu-status');
    let txt = '', cls = '', acao = null;
    const pre = salvoTxt ? salvoTxt + ' · ' : '';
    if (ehGoogle()) {
      const pend = estado.fila.length;
      if (!navigator.onLine && pend) { txt = 'Sem internet · ' + pend + (pend === 1 ? ' registro guardado' : ' registros guardados') + ' no aparelho, vão para o Drive depois'; cls = 'pend'; }
      else if (ultimoErro) { txt = ultimoErro; cls = 'pend'; acao = ['Sincronizar', () => { guardar.apagar('shape-renovou'); irParaGoogle(false); }]; }
      else if (mostrandoSalvo && (sincronizando || pend)) { txt = pre + 'Salvando no seu Google Drive…'; cls = 'salvando'; }
      else if (mostrandoSalvo) {
        txt = pre + '✓ Salvo no seu Google Drive'; cls = 'ok';
        if (!salvoTimer) salvoTimer = setTimeout(esconderSalvo, 3000);
      }
    } else if (ehLocal() && naoCoube) { txt = 'Não foi salvo: o espaço do navegador está cheio. Faça um backup no Perfil.'; cls = 'pend'; }
    else if (ehLocal() && mostrandoSalvo) { txt = pre + '✓ Salvo neste aparelho'; cls = 'ok'; }
    st.innerHTML = '';
    st.className = 'menu-status' + (txt ? ' ver ' + cls : '');
    if (!txt) return;
    st.appendChild(el('span', '', txt));
    if (acao) { const b = el('button', 'link', acao[0]); b.type = 'button'; b.onclick = acao[1]; st.appendChild(b); }
  }

  // ---------- Telas e menu ----------
  function mostrar(tela) {
    $('tela-login').classList.toggle('escondido', tela !== 'login');
    $('tela-boas-vindas').classList.toggle('escondido', tela !== 'boas-vindas');
    $('tela-app').classList.toggle('escondido', tela !== 'app');
    window.scrollTo(0, 0); $('conteudo').scrollTop = 0;
  }
  $('btn-google').onclick = () => { $('msg-login').className = 'msg'; $('msg-login').textContent = 'Abrindo o Google…'; irParaGoogle(false); };
  $('btn-sair').onclick = () => {
    if (ehGoogle() && estado.fila.length && !confirm('Há ' + estado.fila.length + ' registro(s) que ainda não subiram para o Drive e serão perdidos. Sair mesmo assim?')) return;
    sair();
  };

  // nome: [título, ícone, tela pai (para o botão voltar), bloco da página]
  const SECOES = {
    home: ['Ginga', 'logo'],
    perfil: ['Perfil', 'perfil'],
    painel: ['Painel', 'painel'],
    hidratacao: ['Hidratação', 'agua', 'home'],
    treino: ['Treino', 'treino', 'home'],
    dieta: ['Dieta', 'dieta', 'home'],
    suplementacao: ['Suplementação', 'suplemento', 'home'],
    sono: ['Sono', 'sono', 'home'],
    alcool: ['Álcool', 'alcool', 'home'],
    'cad-treino': ['Meus treinos', 'treino', 'home', 'cadastro'],
    'cad-exercicio': ['Exercícios', 'exercicio', 'home', 'cadastro'],
    'cad-alimento': ['Alimentos', 'dieta', 'home', 'cadastro'],
    'cad-suplemento': ['Suplementos', 'suplemento', 'home', 'cadastro'],
  };
  // aba do menu que fica acesa em cada tela
  const MENU_DE = (n) => (SECOES[n][2] ? MENU_DE(SECOES[n][2]) : n);
  let secao = guardar.ler('shape-secao', 'home');
  if (secao === 'treinos') secao = 'treino';
  // aberto pelo link geral (lab/): ?lab=1 mostra o caminho de volta; ir=<tela> já abre na tela escolhida
  (function lerLinkGeral() {
    const q = new URLSearchParams(location.search);
    try {
      if (q.has('lab')) sessionStorage.setItem('glab', '1');
      if (sessionStorage.getItem('glab')) document.querySelectorAll('.volta-lab').forEach((a) => a.classList.remove('escondido'));
    } catch (e) { /* */ }
    if (!q.has('lab')) return;
    secao = q.get('ir') || 'home';
    guardar.gravar('shape-secao', secao); // continua valendo se o Google precisar renovar o acesso no caminho
    history.replaceState(null, '', base() + location.hash);
  })();
  if (!SECOES[secao]) secao = 'home';

  function irPara(nome) {
    terminouEdicao();
    if (nome !== secao && secao.indexOf('cad-') === 0) limparFormCad();
    if (nome !== secao && diaTela[nome] !== undefined) diaTela[nome] = hoje();
    fecharFolha();
    secao = SECOES[nome] ? nome : 'home';
    if (MODULO_DA_SECAO[secao] && !moduloAtivo(MODULO_DA_SECAO[secao])) secao = 'home'; // módulo desligado
    guardar.gravar('shape-secao', secao);
    const [titulo, icone, pai, bloco] = SECOES[secao];
    document.querySelectorAll('[data-secao]').forEach((s) => s.classList.toggle('escondido', s.dataset.secao !== (bloco || secao)));
    document.querySelectorAll('nav [data-ir]').forEach((b) => {
      const ativo = b.dataset.ir === MENU_DE(secao);
      b.classList.toggle('ativo', ativo);
      b.setAttribute('aria-current', ativo ? 'page' : 'false');
    });
    if (secao === 'home') $('titulo-secao').innerHTML = '<span class="wordmark">G<span class="simbolo">/</span>inga</span>';
    else $('titulo-secao').textContent = titulo;
    $('ic-secao').innerHTML = '<svg' + (icone === 'logo' ? ' class="logo"' : '') + '><use href="#i-' + icone + '"/></svg>';
    $('voltar').classList.toggle('escondido', !pai);
    document.title = secao === 'home' ? 'Ginga' : titulo + ' · Ginga';
    $('conteudo').scrollTop = 0;
    desenhar();
  }
  document.querySelectorAll('[data-ir]').forEach((b) => { b.onclick = () => irPara(b.dataset.ir); });
  $('voltar').onclick = () => irPara(SECOES[secao][2] || 'home');

  // botões (i): mostram/escondem a explicação
  document.querySelectorAll('[data-info]').forEach((b) => {
    b.setAttribute('aria-expanded', 'false');
    b.onclick = () => {
      const t = $(b.dataset.info); const abrir = t.classList.contains('escondido');
      t.classList.toggle('escondido', !abrir); b.setAttribute('aria-expanded', String(abrir));
    };
  });

  // ---------- Acompanhamentos (módulos que a pessoa liga e desliga) ----------
  const MODULOS = [
    { id: 'treino', nome: 'Treino', ic: 'treino', desc: 'Registre seus treinos e acompanhe a semana.' },
    { id: 'hidratacao', nome: 'Hidratação', ic: 'agua', desc: 'Metas de água pelo seu peso e pelos treinos do dia.' },
    { id: 'dieta', nome: 'Dieta', ic: 'dieta', desc: 'Registre as refeições e veja calorias, proteína e fibra do dia.' },
    { id: 'suplementacao', nome: 'Suplementação', ic: 'suplemento', desc: 'Marque as doses que tomou e controle o estoque.' },
    { id: 'sono', nome: 'Sono', ic: 'sono', desc: 'Horas dormidas e nota da noite, com ou sem relógio.' },
    { id: 'alcool', nome: 'Álcool', ic: 'alcool', desc: 'Doses da semana com meta máxima; as calorias entram na dieta.' },
  ];
  // módulos que entraram depois (versão 2: sono e álcool). Quem já tinha escolhido os módulos recebe os novos ligados uma vez.
  const VERSAO_MODULOS = '2';
  function ligarModulosNovos() {
    if (!pref('boas_vindas', '') || pref('modulos_v', '') >= VERSAO_MODULOS) return;
    const v = pref('modulos', null);
    if (v !== null) { const l = v.split(',').filter(Boolean); ['sono', 'alcool'].forEach((m) => { if (l.indexOf(m) < 0) l.push(m); }); definirPref('modulos', l.join(',')); }
    definirPref('modulos_v', VERSAO_MODULOS);
  }
  const MODULO_DA_SECAO = {
    treino: 'treino', 'cad-treino': 'treino', 'cad-exercicio': 'treino', hidratacao: 'hidratacao',
    dieta: 'dieta', 'cad-alimento': 'dieta', suplementacao: 'suplementacao', 'cad-suplemento': 'suplementacao',
    sono: 'sono', alcool: 'alcool',
  };
  const modulosAtivos = () => { const v = pref('modulos', null); return v === null ? MODULOS.map((m) => m.id) : v.split(',').filter(Boolean); };
  const moduloAtivo = (id) => modulosAtivos().indexOf(id) >= 0;

  // desenha a lista com as chaves liga/desliga; aoMudar(id, ligado, chave)
  function desenharModulos(box, ligados, aoMudar) {
    box.innerHTML = '';
    MODULOS.forEach((m) => {
      const row = el('label', 'modulo');
      row.innerHTML = '<svg><use href="#i-' + m.ic + '"/></svg>';
      const t = el('div', 'mod-txt'); const b = el('b', '', m.nome);
      if (m.breve) b.appendChild(el('span', 'tag', 'em breve'));
      t.appendChild(b); t.appendChild(el('small', '', m.desc)); row.appendChild(t);
      const ch = el('input', 'chave'); ch.type = 'checkbox'; ch.setAttribute('role', 'switch'); ch.checked = ligados.indexOf(m.id) >= 0;
      ch.setAttribute('aria-label', m.nome);
      ch.addEventListener('change', () => aoMudar(m.id, ch.checked, ch));
      row.appendChild(ch); box.appendChild(row);
    });
  }

  // Perfil: liga/desliga com confirmação
  function desenharModulosPerfil() {
    desenharModulos($('perfil-modulos'), modulosAtivos(), (id, ligado, ch) => {
      const m = MODULOS.find((x) => x.id === id);
      const atuais = modulosAtivos();
      if (!ligado && atuais.length <= 1) { ch.checked = true; avisar('Deixe pelo menos um acompanhamento ligado'); return; }
      const ok = confirm(ligado ? 'Ativar ' + m.nome + '? Ele vai aparecer na tela inicial.'
        : 'Desativar ' + m.nome + '? Ele some da tela inicial. Nada do que você já registrou é apagado.');
      if (!ok) { ch.checked = !ligado; return; }
      const novos = MODULOS.map((x) => x.id).filter((x) => (x === id ? ligado : atuais.indexOf(x) >= 0));
      definirPref('modulos', novos.join(','));
      aplicarModulos(); salvou(m.nome + (ligado ? ' ativado' : ' desativado'));
    });
  }

  // mostra na tela inicial e no painel só o que está ligado
  function aplicarModulos() {
    const at = modulosAtivos();
    document.querySelectorAll('[data-modulo]').forEach((e) => e.classList.toggle('escondido', at.indexOf(e.dataset.modulo) < 0));
    const nCad = Array.from($('grade-cad').children).filter((b) => !b.classList.contains('escondido')).length;
    ['rot-cad', 'grade-cad'].forEach((id) => $(id).classList.toggle('escondido', !nCad));
    if (!nCad) $('info-cad').classList.add('escondido');
    $('grade-cad').dataset.n = nCad;
    $('painel-agua').classList.toggle('escondido', at.indexOf('hidratacao') < 0);
  }

  // ---------- Perfil ----------
  // Cada vez que a pessoa salva o perfil, uma linha nova vai para a aba Perfil (fica o histórico do peso).
  // Para cada dia vale o último perfil salvo até aquele dia; antes do primeiro, vale o primeiro.
  const perfisOrdenados = () => estado.perfil.slice().sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));
  function perfilNoDia(dia) {
    const ps = perfisOrdenados().filter((p) => p.peso_kg > 0);
    if (!ps.length) return null;
    const ate = ps.filter((p) => diaDe(p.registrado_em) <= dia);
    return ate.length ? ate[ate.length - 1] : ps[0];
  }
  const perfilAtual = () => { const ps = perfisOrdenados(); return ps.length ? ps[ps.length - 1] : null; };

  // ---- Indicadores do perfil (IMC, % de gordura e % de massa magra) ----
  const CAMPOS_PERFIL = ['idade', 'peso_kg', 'altura_cm', 'sexo', 'massa_gorda_kg', 'massa_magra_kg', 'tempo_treino', 'condicionamento', 'objetivo'];
  const arred = (v, casas) => { const f = Math.pow(10, casas); return Math.round(v * f) / f; };
  // massa gorda + massa magra = peso. Se a pessoa informar só uma, a outra é o peso menos ela.
  function indicadores(peso, altura, gorda, magra) {
    const r = { imc: '', gorda: '', magra: '', pctG: '', pctM: '', calcG: false, calcM: false };
    if (peso > 0 && altura > 0) r.imc = arred(peso / Math.pow(altura / 100, 2), 1);
    if (peso > 0) {
      if (gorda > 0 && !(magra > 0) && gorda < peso) { magra = arred(peso - gorda, 1); r.calcM = true; }
      if (magra > 0 && !(gorda > 0) && magra < peso) { gorda = arred(peso - magra, 1); r.calcG = true; }
      if (gorda > 0) { r.gorda = gorda; r.pctG = arred((gorda / peso) * 100, 1); }
      if (magra > 0) { r.magra = magra; r.pctM = arred((magra / peso) * 100, 1); }
    }
    return r;
  }
  function classeImc(imc) {
    if (!imc) return null;
    if (imc < 18.5) return { nome: 'Baixo peso', cls: 'bom', pos: 0 };
    if (imc < 25) return { nome: 'Adequado', cls: 'excelente', pos: 1 };
    if (imc < 30) return { nome: 'Sobrepeso', cls: 'bom', pos: 2 };
    return { nome: 'Obesidade', cls: 'ruim', pos: 3 };
  }
  const n1 = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const lerNum = (id) => { const v = String($(id).value).replace(',', '.').trim(); return v === '' ? 0 : Number(v) || 0; };

  // mostra os indicadores com o que está digitado agora no formulário (atualiza enquanto digita)
  function desenharIndicadores() {
    const r = indicadores(lerNum('p-peso_kg'), lerNum('p-altura_cm'), lerNum('p-massa_gorda_kg'), lerNum('p-massa_magra_kg'));
    const c = classeImc(r.imc);
    $('ind-imc').textContent = r.imc ? n1(r.imc) : '—';
    const t = $('ind-imc-txt'); t.innerHTML = '';
    if (c) t.appendChild(chip(c.cls, c.nome)); else t.textContent = 'informe peso e altura';
    $('ind-gord').textContent = r.pctG !== '' ? n1(r.pctG) + '%' : '—';
    $('ind-gord-txt').textContent = r.pctG !== '' ? n1(r.gorda) + ' kg' + (r.calcG ? ' · calculado' : '') : 'informe a massa gorda';
    $('ind-magra').textContent = r.pctM !== '' ? n1(r.pctM) + '%' : '—';
    $('ind-magra-txt').textContent = r.pctM !== '' ? n1(r.magra) + ' kg' + (r.calcM ? ' · calculado' : '') : 'informe a massa magra';
    // marcador na faixa do IMC (escala de 15 a 40)
    const m = $('faixa-imc-marca');
    $('faixa-imc').classList.toggle('escondido', !r.imc);
    if (r.imc) m.style.left = Math.max(0, Math.min(100, ((r.imc - 15) / 25) * 100)) + '%';
    // placeholders mostram o valor que o app vai calcular
    $('p-massa_magra_kg').placeholder = r.calcM ? n1(r.magra) + ' (calculado)' : 'opcional';
    $('p-massa_gorda_kg').placeholder = r.calcG ? n1(r.gorda) + ' (calculado)' : 'opcional';
    const g = lerNum('p-massa_gorda_kg'), mg = lerNum('p-massa_magra_kg'), peso = lerNum('p-peso_kg');
    const dif = g > 0 && mg > 0 && peso > 0 ? arred(g + mg - peso, 1) : 0;
    $('p-dica-massa').textContent = Math.abs(dif) >= 1
      ? 'Atenção: gorda + magra = ' + n1(g + mg) + ' kg, mas o peso é ' + n1(peso) + ' kg. Confira os valores (as % usam o peso).'
      : 'Preencha uma das duas (a outra é o peso menos ela) ou as duas, como vieram na sua avaliação (bioimpedância, dobras cutâneas…).';
    $('p-dica-massa').classList.toggle('alerta', Math.abs(dif) >= 1);
  }

  let histTudo = false;
  function desenharHistorico() {
    const ps = perfisOrdenados().filter((p) => p.peso_kg > 0).reverse();
    const tb = $('tab-hist'); tb.innerHTML = '';
    if (!ps.length) { const tr = el('tr'); const td = el('td', 'vazio', 'Nenhuma atualização ainda.'); td.colSpan = 5; tr.appendChild(td); tb.appendChild(tr); }
    (histTudo ? ps : ps.slice(0, 8)).forEach((p, i) => {
      // linhas antigas (antes desta versão) não têm os indicadores gravados: calcula na hora
      const r = indicadores(p.peso_kg, p.altura_cm, p.massa_gorda_kg, p.massa_magra_kg);
      const imc = p.imc || r.imc, pg = p.pct_gordura || r.pctG, pm = p.pct_massa_magra || r.pctM;
      const ant = ps[i + 1];
      const tr = el('tr');
      tr.appendChild(el('td', '', new Date(p.registrado_em).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })));
      const tdp = el('td', 'num', n1(p.peso_kg));
      if (ant && ant.peso_kg && ant.peso_kg !== p.peso_kg) {
        const d = arred(p.peso_kg - ant.peso_kg, 1);
        tdp.appendChild(el('small', 'var ' + (d > 0 ? 'sobe-n' : 'desce-n'), (d > 0 ? ' +' : ' −') + n1(Math.abs(d))));
      }
      tr.appendChild(tdp);
      tr.appendChild(el('td', 'num', imc ? n1(imc) : '—'));
      tr.appendChild(el('td', 'num', pg ? n1(pg) + '%' : '—'));
      tr.appendChild(el('td', 'num', pm ? n1(pm) + '%' : '—'));
      tb.appendChild(tr);
    });
    $('hist-mais').classList.toggle('escondido', ps.length <= 8);
    $('hist-mais').textContent = histTudo ? 'Mostrar menos' : 'Ver tudo (' + ps.length + ')';
  }
  $('hist-mais').onclick = () => { histTudo = !histTudo; desenharHistorico(); };

  function preencherPerfil() {
    const p = perfilAtual();
    const campos = CAMPOS_PERFIL;
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#form-perfil')) return; // não atrapalha quem está digitando
    campos.forEach((c) => {
      const v = p ? p[c] : '';
      $('p-' + c).value = v === 0 || v === undefined || v === null ? '' : String(v);
    });
    // se a massa magra foi calculada (gorda + magra = peso), mostra só a gorda; a magra volta a ser calculada
    if (p && p.massa_gorda_kg > 0 && p.massa_magra_kg > 0 && Math.abs(p.massa_gorda_kg + p.massa_magra_kg - p.peso_kg) < 0.06) $('p-massa_magra_kg').value = '';
    $('perfil-info').textContent = p
      ? 'Última atualização: ' + new Date(p.registrado_em).toLocaleDateString('pt-BR')
      : 'Preencha para o app calcular suas metas de água.';
    desenharIndicadores();
    $('btn-salvar-perfil').classList.toggle('escondido', !!p && !emBoasVindas);
    $('btn-salvar-perfil').textContent = emBoasVindas ? 'Concluir e começar' : 'Salvar alterações';
    if (emBoasVindas) $('perfil-info').textContent = 'Você pode mudar esses dados quando quiser no Perfil.';
  }

  function desenharPerfil() {
    preencherPerfil();
    preencherMetas();
    desenharHistorico();
    desenharModulosPerfil();
    const u = usuarioLocal();
    if (ehGoogle()) {
      $('conta-email').textContent = (conta && conta.email) || 'Conta Google';
      $('conta-onde').textContent = 'Seus dados ficam na planilha "' + (planilha && planilha.nome ? planilha.nome : NOME_PLANILHA) + '" do seu Google Drive.';
      $('btn-backup').textContent = 'Baixar cópia dos dados (.csv)';
      $('backup-info').textContent = 'Os dados já ficam salvos no seu Drive. A cópia abre no Excel ou no Google Planilhas.';
    } else {
      $('conta-email').textContent = (u ? u.nome : 'Usuário') + ' · sem conta';
      $('conta-onde').textContent = 'Seus dados ficam só neste aparelho. Se apagar o app ou os dados do navegador, eles se perdem: faça backup.';
      $('btn-backup').textContent = 'Fazer backup (.json)';
      const ult = Number(guardar.ler('shape-backup-' + sessao.id, 0));
      $('backup-info').textContent = ult ? 'Último backup: ' + new Date(ult).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + '.'
        : 'Você ainda não fez backup. Guarde o arquivo no iCloud, Google Drive ou mande para o seu e-mail.';
    }
    $('btn-restaurar').classList.toggle('escondido', !ehLocal());
    $('btn-apagar-local').classList.toggle('escondido', !ehLocal());
    $('btn-sair').textContent = ehLocal() ? 'Sair (trocar de usuário)' : 'Sair';
    dicaInstalar($('perfil-instalar'), ehLocal());
    if (!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#form-contato'))) {
      $('c-email').value = pref('relatorio_email', '');
      $('c-whats').value = pref('relatorio_whatsapp', '');
      $('c-salvar').classList.add('escondido');
    }
  }

  // o botão de salvar só aparece quando algo foi mudado
  ['input', 'change'].forEach((ev) => $('form-perfil').addEventListener(ev, () => { $('btn-salvar-perfil').classList.remove('escondido'); desenharIndicadores(); }));
  $('form-perfil').addEventListener('submit', (e) => {
    e.preventDefault();
    const n = (id) => Number(String($(id).value).replace(',', '.'));
    const idade = Math.round(n('p-idade'));
    const peso = Math.round(n('p-peso_kg') * 10) / 10;
    const altura = Math.round(n('p-altura_cm'));
    if (!(peso >= 20 && peso <= 300)) { avisar('Informe o peso em kg (entre 20 e 300)'); $('p-peso_kg').focus(); return; }
    if ($('p-idade').value && !(idade >= 5 && idade <= 120)) { avisar('Idade deve ficar entre 5 e 120 anos'); return; }
    if ($('p-altura_cm').value && !(altura >= 80 && altura <= 250)) { avisar('Altura em centímetros (ex.: 175)'); return; }
    const gorda = arred(lerNum('p-massa_gorda_kg'), 1), magra = arred(lerNum('p-massa_magra_kg'), 1);
    if (gorda && !(gorda > 0 && gorda < peso)) { avisar('A massa gorda deve ser menor que o peso'); $('p-massa_gorda_kg').focus(); return; }
    if (magra && !(magra > 0 && magra <= peso)) { avisar('A massa magra deve ser menor que o peso'); $('p-massa_magra_kg').focus(); return; }
    const r = indicadores(peso, altura, gorda, magra);
    const novo = {
      id: novoId(), idade: idade || '', peso_kg: peso, altura_cm: altura || '',
      tempo_treino: $('p-tempo_treino').value, condicionamento: $('p-condicionamento').value, objetivo: $('p-objetivo').value,
      registrado_em: new Date().toISOString(), sexo: $('p-sexo').value,
      massa_gorda_kg: r.gorda, massa_magra_kg: r.magra, imc: r.imc, pct_gordura: r.pctG, pct_massa_magra: r.pctM,
    };
    const ant = perfilAtual();
    const igual = ant && CAMPOS_PERFIL.every((c) => String(ant[c] === undefined || ant[c] === null ? '' : ant[c]) === String(novo[c]));
    if (!igual) registrar('Perfil', novo);
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    if (emBoasVindas) { concluirBoasVindas(); return; }
    salvou('Perfil salvo');
  });

  // contatos do relatório
  ['input', 'change'].forEach((ev) => $('form-contato').addEventListener(ev, () => $('c-salvar').classList.remove('escondido')));
  $('form-contato').addEventListener('submit', (e) => {
    e.preventDefault();
    const em = $('c-email').value.trim(); const wa = $('c-whats').value.trim();
    if (em && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { avisar('E-mail inválido'); $('c-email').focus(); return; }
    if (wa && wa.replace(/\D/g, '').length < 10) { avisar('WhatsApp: informe com DDD'); $('c-whats').focus(); return; }
    if (em !== pref('relatorio_email', '')) definirPref('relatorio_email', em);
    if (wa !== pref('relatorio_whatsapp', '')) definirPref('relatorio_whatsapp', wa);
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    $('c-salvar').classList.add('escondido'); salvou('Contatos salvos');
  });

  // ---------- Treinos ----------
  const TIPOS_TREINO = { musculacao: 'Musculação', cardio: 'Cárdio' };

  // Adicional de água (ml) pelos treinos registrados NO MESMO DIA, segundo a tabela do Fernando.
  // Cárdio (com ou sem musculação) usa a tabela do cárdio com o total de minutos do dia;
  // só musculação usa a tabela da musculação.
  function adicionalPorTreino(dia) {
    const ts = estado.treinos.filter((t) => t.dia === dia && t.minutos > 0);
    if (!ts.length) return { ml: 0, treinos: [] };
    const min = ts.reduce((s, t) => s + t.minutos, 0);
    const temCardio = ts.some((t) => t.tipo === 'cardio');
    let ml;
    if (temCardio) ml = min <= 15 ? 100 : min <= 45 ? 200 : min <= 60 ? 350 : 500;
    else ml = min < 15 ? 0 : min <= 45 ? 100 : min <= 60 ? 250 : 400;
    return { ml, treinos: ts, minutos: min, cardio: temCardio };
  }

  // Atividades: [nome, conta como (musculacao | cardio) para a meta de água, tem distância]
  const ATIVIDADES = [
    ['Musculação', 'musculacao'], ['Treino funcional', 'musculacao'], ['HIIT', 'cardio'],
    ['Corrida', 'cardio', 1], ['Caminhada', 'cardio', 1], ['Ciclismo', 'cardio', 1], ['Bike ergométrica', 'cardio', 1],
    ['Natação', 'cardio', 1], ['Elíptico', 'cardio'], ['Escada', 'cardio'], ['Remo', 'cardio', 1],
    ['Esportes (futebol, tênis…)', 'cardio'], ['Lutas', 'cardio'], ['Dança', 'cardio'],
    ['Yoga', 'musculacao'], ['Pilates', 'musculacao'], ['Alongamento / mobilidade', 'musculacao'], ['Outro', 'cardio'],
  ];
  const ATIV = {}; ATIVIDADES.forEach((a) => { ATIV[a[0]] = { tipo: a[1], distancia: !!a[2] }; });
  const NOMES_ATIV = ATIVIDADES.map((a) => a[0]);
  const ESFORCO = (n) => (n <= 3 ? 'Fácil' : n <= 6 ? 'Moderado' : n <= 8 ? 'Difícil' : 'Máximo');
  const nomeAtividade = (t) => t.atividade || TIPOS_TREINO[t.tipo] || t.tipo;
  const num = (v, casas) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas || 0 });

  (function montarForm() {
    const sel = $('t-atividade');
    NOMES_ATIV.forEach((n) => sel.appendChild(el('option', '', n)));
    const box = $('t-esforco');
    for (let i = 1; i <= 10; i++) {
      const b = el('button', 'e' + Math.ceil(i / 2.5), String(i)); b.type = 'button'; b.setAttribute('role', 'radio'); b.dataset.v = i;
      b.onclick = () => marcarEsforco(Number($('t-esforco').dataset.v) === i ? '' : i);
      box.appendChild(b);
    }
  })();
  function marcarEsforco(v) {
    $('t-esforco').dataset.v = v || '';
    $('t-esforco').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(v && Number(b.dataset.v) <= v)));
    $('t-esforco-txt').textContent = v ? v + ' · ' + ESFORCO(v) : 'toque para avaliar';
    if (typeof atualizarCalculoKcal === 'function') atualizarCalculoKcal();
  }
  function ajustarCampos() {
    const a = ATIV[$('t-atividade').value] || {};
    $('rot-distancia').classList.toggle('apagado', !a.distancia);
  }
  $('t-atividade').addEventListener('change', () => { ajustarCampos(); atualizarCalculoKcal(); });
  ['t-minutos', 't-distancia_km', 't-dia'].forEach((id) => $(id).addEventListener('input', () => atualizarCalculoKcal()));
  $('t-calcular').addEventListener('change', () => {
    guardar.gravar('shape-calc-kcal', $('t-calcular').checked);
    if (!$('t-calcular').checked) { $('t-kcal_ativas').value = ''; $('t-kcal_totais').value = ''; } // sem cálculo: em branco para preencher
    atualizarCalculoKcal();
  });

  // ---- Calorias estimadas do treino (sem relógio) ----
  // Compêndio de Atividades Físicas para Adultos 2024 (Herrmann et al., J Sport Health Sci 2024; pacompendium.com).
  // MET de cada atividade em 4 níveis de esforço: leve (esforço 1–3), moderado (4–6 ou sem nota), vigoroso (7–8), muito vigoroso (9–10).
  // Gasto em repouso por hora = TMB de Mifflin-St Jeor ÷ 24 (o "MET corrigido" do Compêndio, usando o seu metabolismo);
  // sem sexo/idade/altura no perfil, usa 1 kcal por kg por hora (o MET padrão).
  // Calorias totais = MET × repouso × horas. Calorias ativas = (MET − 1) × repouso × horas (tira o que gastaria parado).
  const MET_ATIV = {
    'Musculação': [[3.5, '02054'], [3.5, '02054'], [6.0, '02050'], [6.0, '02050']],
    'Treino funcional': [[3.5, '02034'], [5.0, '02035'], [7.5, '02040'], [7.5, '02040']],
    'HIIT': [[7.0, '02210'], [7.0, '02210'], [11.0, '02214'], [11.0, '02214']],
    'Corrida': [[6.0, '12010'], [7.5, '12020'], [9.3, '12050'], [11.0, '12070']],
    'Caminhada': [[3.0, '17170'], [3.8, '17190'], [4.8, '17200'], [5.5, '17220']],
    'Ciclismo': [[4.0, '01010'], [6.8, '01020'], [8.0, '01030'], [10.0, '01040']],
    'Bike ergométrica': [[4.0, '01214'], [6.0, '01220'], [10.8, '01236'], [12.5, '01240']],
    'Natação': [[5.8, '18240'], [6.0, '18310'], [8.0, '18290'], [9.8, '18230']],
    'Elíptico': [[5.0, '02048'], [5.0, '02048'], [9.0, '02049'], [9.0, '02049']],
    'Escada': [[9.3, '02065'], [9.3, '02065'], [9.3, '02065'], [9.3, '02065']],
    'Remo': [[5.0, '02071'], [7.3, '02070'], [11.0, '02073'], [14.0, '02074']],
    'Esportes (futebol, tênis…)': [[4.5, '15685'], [7.0, '15610'], [8.0, '15690'], [9.5, '15605']],
    'Lutas': [[5.3, '15425'], [7.8, '15120'], [10.3, '15430'], [11.3, '15433']],
    'Dança': [[3.0, '03040'], [3.8, '03070'], [5.5, '03030'], [7.3, '03029']],
    'Yoga': [[2.3, '02175'], [2.7, '02185'], [3.5, '02180'], [4.0, '02160']],
    'Pilates': [[1.8, '02103'], [2.8, '02105'], [2.8, '02105'], [2.8, '02105']],
    'Alongamento / mobilidade': [[2.3, '02101'], [2.3, '02101'], [2.3, '02101'], [2.3, '02101']],
    // sem código próprio: faixas de intensidade do ACSM (Garber et al., 2011): leve < 3, moderada 3–5,9, vigorosa ≥ 6 MET
    'Outro': [[2.5, ''], [4.5, ''], [7.0, ''], [9.0, '']],
  };
  // pela velocidade (quando tem distância): [km/h até, MET, código]
  const MET_VELOC = {
    'Corrida': [[6.9, 6.5, '12028'], [7.9, 7.8, '12029'], [8.6, 8.5, '12030'], [9.5, 9.0, '12045'], [10.4, 9.3, '12050'], [11.0, 10.5, '12060'], [11.7, 11.0, '12070'],
      [12.5, 11.8, '12080'], [13.4, 12.0, '12090'], [14.1, 12.5, '12100'], [14.8, 13.0, '12110'], [16.6, 14.8, '12120'], [18.5, 16.8, '12130'], [20.1, 18.5, '12132'], [21.7, 19.8, '12134'], [99, 23.0, '12135']],
    'Caminhada': [[3.9, 2.8, '17152'], [4.4, 3.0, '17170'], [5.5, 3.8, '17190'], [6.3, 4.8, '17200'], [7.1, 5.5, '17220'], [7.9, 7.0, '17230'], [99, 8.5, '17231']],
    'Ciclismo': [[16.0, 4.0, '01010'], [19.2, 6.8, '01020'], [22.4, 8.0, '01030'], [25.6, 10.0, '01040'], [32.2, 12.0, '01050'], [99, 16.8, '01060']],
    'Natação': [[2.5, 5.8, '18292'], [3.6, 8.0, '18290'], [99, 10.5, '18280']], // km/h (≈ 41 m/min e 60 m/min)
  };
  const nivelEsforco = (v) => (!v ? 1 : v <= 3 ? 0 : v <= 6 ? 1 : v <= 8 ? 2 : 3);
  const NIVEIS = ['leve', 'moderado', 'vigoroso', 'muito vigoroso'];
  // exercício de musculação: agachamento e levantamento terra = 5,0 MET (02052); peso do corpo = 3,0 (02056) / 6,5 intenso (02057);
  // mobilidade = 2,3 (02101); aeróbico = 7,0 (02210); os demais = 3,5 (02054). Esforço 7 ou mais: pelo menos 6,0 (02050).
  function metExercicio(g, nivel) {
    const cad = exercicioPorId(g.exercicio_id) || {};
    const nome = semAcento(g.exercicio + ' ' + (cad.variacao || ''));
    const grupo = g.grupo || cad.grupo || '';
    if (grupo === 'Mobilidade') return [2.3, '02101'];
    if (grupo === 'Aeróbico') return nivel >= 2 ? [11.0, '02214'] : [7.0, '02210'];
    if ((cad.equipamento || '') === 'Peso do corpo') return nivel >= 2 ? [6.5, '02057'] : [3.0, '02056'];
    if (/agach|terra|deadlift|stiff|good morning/.test(nome)) return nivel >= 2 ? [6.0, '02050'] : [5.0, '02052'];
    return nivel >= 2 ? [6.0, '02050'] : [3.5, '02054'];
  }
  function estimarKcal(o) {
    const p = perfilNoDia(o.dia || hoje());
    if (!p || !(p.peso_kg > 0)) return { erro: 'Preencha o peso no Perfil para o app calcular as calorias.' };
    if (!(o.minutos > 0)) return { erro: 'Informe a duração para calcular.' };
    const tmb = tmbDe(p);
    const repouso = tmb ? tmb / 24 : p.peso_kg; // kcal por hora parado
    const nivel = nivelEsforco(o.esforco);
    const tab = MET_ATIV[o.atividade] || MET_ATIV.Outro;
    let met = tab[nivel][0], codigos = tab[nivel][1] ? [tab[nivel][1]] : [], como = o.atividade + ', esforço ' + NIVEIS[nivel] + (o.esforco ? '' : ' (sem nota de esforço)');
    const kmh = o.distancia_km > 0 ? o.distancia_km / (o.minutos / 60) : 0;
    if (kmh && MET_VELOC[o.atividade]) {
      const f = MET_VELOC[o.atividade].find((x) => kmh <= x[0]);
      met = f[1]; codigos = [f[2]]; como = o.atividade + ' a ' + numBR(kmh, 1) + ' km/h';
    } else if (o.atividade === 'Musculação' && o.exercicios && o.exercicios.length) {
      // média dos METs dos exercícios, pesada pelo número de séries (aquecimento conta metade)
      let soma = 0, peso = 0; const cods = {};
      o.exercicios.forEach((g) => g.linhas.forEach((l) => {
        const series = Number(l.series) || 1; const w = series * (l.tipo === 'aquecimento' ? 0.5 : 1);
        const mx = l.tipo === 'aquecimento' ? [3.5, '02054'] : metExercicio(g, nivel);
        soma += mx[0] * w; peso += w; cods[mx[1]] = 1;
      }));
      if (peso) { met = Math.round((soma / peso) * 10) / 10; codigos = Object.keys(cods); como = 'Musculação com ' + o.exercicios.length + (o.exercicios.length === 1 ? ' exercício' : ' exercícios') + ', esforço ' + NIVEIS[nivel]; }
    }
    const h = o.minutos / 60;
    return { met, total: Math.round(met * repouso * h), ativas: Math.round(Math.max(0, met - 1) * repouso * h), repouso, tmb, como, codigos, peso: p.peso_kg };
  }
  // tempo estimado pelas séries (quando a duração está em branco): cada série ≈ repetições × 3 s + 90 s de descanso
  // (ACSM, 2009: 1 a 2 min de descanso entre séries para hipertrofia)
  function minutosPelasSeries(gs) {
    let seg = 0; gs.forEach((g) => g.linhas.forEach((l) => { seg += (Number(l.series) || 1) * ((Number(l.repeticoes) || 10) * 3 + 90); }));
    return Math.round(seg / 60);
  }
  function atualizarCalculoKcal(inicio) {
    const ligado = $('t-calcular').checked;
    const info = $('t-calc-info');
    ['t-kcal_ativas', 't-kcal_totais'].forEach((id) => { $(id).readOnly = ligado; $(id).classList.toggle('calculado', ligado); });
    info.classList.toggle('escondido', !ligado);
    if (!ligado) return;
    const exs = editorTreino.get();
    let minutos = Math.round(Number($('t-minutos').value)) || 0;
    let estimouMin = false;
    if (!minutos && exs.length) { minutos = minutosPelasSeries(exs); estimouMin = true; }
    const r = estimarKcal({ atividade: $('t-atividade').value, minutos, distancia_km: Number(String($('t-distancia_km').value).replace(',', '.')) || 0,
      esforco: Number($('t-esforco').dataset.v) || 0, exercicios: exs, dia: $('t-dia').value || hoje() });
    info.innerHTML = '';
    if (r.erro) { info.textContent = r.erro; if (!inicio) { $('t-kcal_ativas').value = ''; $('t-kcal_totais').value = ''; } return; }
    $('t-kcal_ativas').value = String(r.ativas); $('t-kcal_totais').value = String(r.total);
    info.appendChild(el('b', '', '≈ ' + num(r.ativas) + ' kcal ativas · ' + num(r.total) + ' kcal totais'));
    info.appendChild(el('div', '', r.como + ': ' + numBR(r.met, 1) + ' MET' + (r.codigos.length ? ' (Compêndio 2024, código ' + r.codigos.join(', ') + ')' : ' (faixa de intensidade do ACSM)') +
      ' × ' + num(r.repouso, 0) + ' kcal/h em repouso' + (r.tmb ? ' (seu metabolismo basal ÷ 24)' : ' (1 kcal por kg; complete sexo, idade e altura no Perfil para ficar mais preciso)') +
      ' × ' + numBR(minutos / 60, 2) + ' h' + (estimouMin ? ' (tempo estimado pelas séries; preencha a duração)' : '') + '.'));
    info.appendChild(el('div', 'muted', 'Ativas = sem o que você gastaria parado. É uma estimativa: relógio com frequência cardíaca costuma ser mais preciso. A nota de esforço muda o nível. Mudou séries ou repetições? O cálculo acompanha.'));
  }

  let treinoEditando = null;
  let editorPronto = false;
  const editorTreino = criarEditorEx($('t-ex'), () => { if (editorPronto) atualizarCalculoKcal(); }); // exercícios do treino (séries, repetições e carga)
  editorPronto = true;
  const CAMPOS_TREINO = ['minutos', 'kcal_ativas', 'kcal_totais', 'distancia_km', 'fc_media', 'obs', 'local', 'hora', 'dia', 'atividade'];
  function preencherFormTreino(t) {
    CAMPOS_TREINO.forEach((c) => { $('t-' + c).value = t && t[c] !== undefined && t[c] !== '' ? String(t[c]) : ''; });
    if (!t || !t.atividade) $('t-atividade').value = t && t.tipo === 'cardio' ? 'Outro' : 'Musculação';
    if (!$('t-dia').value) $('t-dia').value = hoje();
    marcarEsforco(t && t.esforco ? Number(t.esforco) : '');
    ajustarCampos();
    // calcular as calorias: no treino já salvo, vale o que foi escolhido nele; no novo, a última escolha da pessoa
    $('t-calcular').checked = t && t.id ? t.kcal_estimada === 'sim' : !!guardar.ler('shape-calc-kcal', false);
    editorTreino.set(t ? (t._exercicios || (t.id ? exerciciosDe(t.id) : [])) : []);
    atualizarCalculoKcal(true);
  }
  function limparFormTreino() {
    treinoEditando = null; preencherFormTreino(null);
    const d = new Date(); $('t-hora').value = dd(d.getHours()) + ':' + dd(d.getMinutes());
    $('t-rotulo-form').textContent = 'Registrar treino'; $('t-salvar').textContent = 'Salvar treino';
    $('t-cancelar').classList.add('escondido');
    $('t-salvar-modelo').checked = false; $('t-nome-modelo').value = ''; $('t-rot-nome-modelo').classList.add('escondido');
  }
  $('t-cancelar').onclick = limparFormTreino;
  $('t-salvar-modelo').addEventListener('change', () => {
    $('t-rot-nome-modelo').classList.toggle('escondido', !$('t-salvar-modelo').checked);
    if ($('t-salvar-modelo').checked) $('t-nome-modelo').focus();
  });

  $('form-treino').addEventListener('submit', (e) => {
    e.preventDefault();
    const dia = $('t-dia').value || hoje();
    if (!$('t-minutos').value && $('t-calcular').checked && editorTreino.get().length) $('t-minutos').value = String(minutosPelasSeries(editorTreino.get()));
    const min = Math.round(Number($('t-minutos').value));
    if (!(min >= 1 && min <= 600)) { avisar('Informe a duração em minutos (1 a 600)'); $('t-minutos').focus(); return; }
    if (dia > hoje()) { avisar('A data não pode ser no futuro'); return; }
    const n = (id) => { const v = String($(id).value).replace(',', '.'); return v === '' ? '' : Math.max(0, Number(v)) || 0; };
    const atividade = $('t-atividade').value;
    const t = {
      id: treinoEditando ? treinoEditando.id : novoId(), dia, tipo: (ATIV[atividade] || {}).tipo || 'cardio', minutos: min,
      registrado_em: new Date().toISOString(), treino_id: treinoEditando ? treinoEditando.treino_id : (salvoEscolhido || ''),
      atividade, hora: $('t-hora').value, local: $('t-local').value,
      kcal_ativas: n('t-kcal_ativas') === '' ? '' : Math.round(n('t-kcal_ativas')), kcal_totais: n('t-kcal_totais') === '' ? '' : Math.round(n('t-kcal_totais')),
      distancia_km: (ATIV[atividade] || {}).distancia ? n('t-distancia_km') : '', fc_media: n('t-fc_media') === '' ? '' : Math.round(n('t-fc_media')),
      esforco: Number($('t-esforco').dataset.v) || '', obs: $('t-obs').value.trim(),
      kcal_estimada: $('t-calcular').checked && $('t-kcal_ativas').value !== '' ? 'sim' : '',
    };
    const modelo = $('t-salvar-modelo').checked;
    const nomeModelo = $('t-nome-modelo').value.trim();
    if (modelo && !nomeModelo) { avisar('Dê um nome ao treino salvo'); $('t-nome-modelo').focus(); return; }
    const exs = editorTreino.get();
    emLoteDe(() => {
      if (treinoEditando) remover('Treinos', treinoEditando.id);
      registrar('Treinos', t);
      salvarExercicios(t.id, exs);
      if (modelo) {
        const m = { id: novoId(), nome: nomeModelo, atividade, minutos: min, local: t.local, obs: t.obs, registrado_em: new Date().toISOString() };
        registrar('Meus Treinos', m);
        salvarExercicios(m.id, exs.map((x) => Object.assign({}, x)));
      }
    });
    const txt = (treinoEditando ? 'Treino alterado' : atividade + ' · ' + min + ' min') + (modelo ? ' e salvo para repetir' : '');
    salvoEscolhido = null; limparFormTreino();
    salvou(txt);
  });

  // treinos salvos (Cadastro › Treino): um toque preenche o formulário
  let salvoEscolhido = null;
  function desenharSalvos() {
    const box = $('t-salvos'); box.innerHTML = '';
    const ms = estado.meusTreinos.slice().sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    box.classList.toggle('escondido', !ms.length || !!treinoEditando);
    ms.forEach((m) => {
      const b = el('button', '', m.nome); b.type = 'button'; b.setAttribute('aria-pressed', String(salvoEscolhido === m.id));
      b.onclick = () => {
        salvoEscolhido = m.id;
        preencherFormTreino({ atividade: m.atividade, minutos: m.minutos, local: m.local, obs: m.obs, dia: hoje(), _exercicios: exerciciosDe(m.id) });
        const d = new Date(); $('t-hora').value = dd(d.getHours()) + ':' + dd(d.getMinutes());
        desenharSalvos();
      };
      box.appendChild(b);
    });
  }

  function inicioSemana(dia) { const d = new Date(dia + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); }
  function desenharTreinos() {
    if (!$('t-dia').value) limparFormTreino();
    $('t-dia').max = hoje();
    desenharSalvos();
    // resumo da semana (segunda a domingo)
    const ini = inicioSemana(hoje());
    const sem = estado.treinos.filter((t) => t.dia >= ini && t.dia <= hoje());
    const soma = (c) => sem.reduce((s, t) => s + (Number(t[c]) || 0), 0);
    $('ts-qtd').textContent = sem.length; $('ts-min').textContent = num(soma('minutos'));
    $('ts-kcal').textContent = num(soma('kcal_ativas')); $('ts-km').textContent = num(soma('distancia_km'), 1);

    const lista = $('lista-treinos'); lista.innerHTML = '';
    const ts = estado.treinos.slice().sort((a, b) => ((a.dia + (a.hora || '') + a.registrado_em) < (b.dia + (b.hora || '') + b.registrado_em) ? 1 : -1)).slice(0, 20);
    if (!ts.length) lista.appendChild(el('li', 'vazio', 'Nenhum treino registrado ainda.'));
    ts.forEach((t) => {
      const li = el('li', 'item-clica');
      const d = el('div', 'item-txt');
      d.appendChild(el('span', 'ml', nomeAtividade(t) + (t.local ? ' · ' + t.local.toLowerCase() : '')));
      const quando = (t.dia === hoje() ? 'hoje' : t.dia === somaDias(hoje(), -1) ? 'ontem' : semanaDe(t.dia) + ' ' + diaCurto(t.dia)) + (t.hora ? ' ' + t.hora : '');
      d.appendChild(el('small', '', [quando, t.minutos + ' min', t.kcal_ativas !== '' && t.kcal_ativas !== undefined ? num(t.kcal_ativas) + ' kcal' : '',
        t.distancia_km ? num(t.distancia_km, 2) + ' km' : '', t.fc_media ? t.fc_media + ' bpm' : '', t.esforco ? 'esforço ' + t.esforco : ''].filter(Boolean).join(' · ')));
      const exs = resumoTreinoEx(t.id);
      if (exs) d.appendChild(el('small', 'lista-ex-resumo', exs));
      if (t.obs) d.appendChild(el('small', 'obs-ex', t.obs));
      li.appendChild(d);
      li.onclick = () => {
        treinoEditando = t; salvoEscolhido = null; preencherFormTreino(t);
        $('t-rotulo-form').textContent = 'Editar treino'; $('t-salvar').textContent = 'Salvar alterações';
        $('t-cancelar').classList.remove('escondido'); desenharSalvos();
        $('t-rotulo-form').scrollIntoView({ behavior: 'smooth' });
      };
      const b = el('button', '', '✕'); b.setAttribute('aria-label', 'Apagar treino');
      b.onclick = (ev) => {
        ev.stopPropagation();
        if (!confirm('Apagar ' + nomeAtividade(t) + ' de ' + t.minutos + ' min (' + diaCurto(t.dia) + ')?')) return;
        if (treinoEditando && treinoEditando.id === t.id) limparFormTreino();
        emLoteDe(() => { removerExercicios(t.id); remover('Treinos', t.id); }); salvou('Treino apagado');
      };
      li.appendChild(b);
      lista.appendChild(li);
    });
  }

  // ---------- Cadastros ----------
  const HORARIOS = ['Ao acordar', 'Café da manhã', 'Almoço', 'Pré-treino', 'Pós-treino', 'Tarde', 'Jantar', 'Antes de dormir'];
  const GRUPOS_MUSC = ['Peitoral', 'Dorsal', 'Ombro', 'Trapézio', 'Bíceps', 'Tríceps', 'Antebraço', 'Abdômen', 'Lombar',
    'Quadríceps', 'Posteriores', 'Glúteos', 'Adutores', 'Abdutores', 'Panturrilhas', 'Corpo inteiro', 'Aeróbico', 'Mobilidade'];
  const PEGADAS = ['Pronada', 'Supinada', 'Neutra'];
  const EQUIPAMENTOS = ['Peso do corpo', 'Halteres', 'Barra', 'Máquina', 'Polia / cabo', 'Smith', 'Kettlebell', 'Elástico', 'Banco', 'Bola', 'TRX / suspensão', 'Outro'];
  const GRUPOS_ALI = ['Cereais e pães', 'Feijões e leguminosas', 'Tubérculos', 'Carnes e ovos', 'Peixes', 'Leite e derivados', 'Frutas',
    'Verduras e legumes', 'Gorduras e oleaginosas', 'Bebidas', 'Outros'];
  const FORMAS_SUP = ['Cápsula', 'Cápsula gelatinosa', 'Comprimido', 'Pó', 'Líquido', 'Sachê', 'Goma'];
  const UNID_FORMA = { 'Cápsula': ['cápsula', 'cápsulas'], 'Cápsula gelatinosa': ['cápsula', 'cápsulas'], 'Comprimido': ['comprimido', 'comprimidos'],
    'Pó': ['medida', 'medidas'], 'Líquido': ['dose', 'doses'], 'Sachê': ['sachê', 'sachês'], 'Goma': ['goma', 'gomas'] };
  const numBR = (v, casas) => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: casas === undefined ? 1 : casas });

  // valores por grama de um alimento (as colunas guardam o valor da porção de porcao_g gramas)
  const NUTRI = [['kcal', 'Calorias', 'kcal'], ['proteina_g', 'Proteína', 'g'], ['carbo_g', 'Carboidrato', 'g'], ['acucar_g', 'Açúcar', 'g'], ['gordura_g', 'Gordura', 'g'], ['fibra_g', 'Fibra', 'g']];
  function gramasDaPorcao(i) {
    if (Number(i.porcao_g) > 0) return Number(i.porcao_g);
    const m = String(i.porcao || '').match(/^\s*(\d+(?:[.,]\d+)?)\s*(g|gr|gramas?|ml)\b/i); // versões antigas: "100 g"
    return m ? Number(m[1].replace(',', '.')) : 0;
  }
  function doseSup(i) {
    const mg = Number(i.mg_unidade) || 0, n = Number(i.unidades_dose) || 1;
    const u = UNID_FORMA[i.forma] || ['unidade', 'unidades'];
    if (!mg) return i.dose || '';
    return n + ' ' + u[n === 1 ? 0 : 1] + ' de ' + numBR(mg, 0) + ' mg' + (n > 1 ? ' = ' + numBR(mg * n, 0) + ' mg por dose' : ' por dose');
  }

  const CADASTROS = {
    'cad-treino': { tabela: 'Meus Treinos', novo: 'Novo treino', lista: 'Treinos salvos', vazio: 'Nenhum treino salvo ainda. Ex.: "Treino A – peito", "Corrida 5 km".',
      campos: [
        { c: 'nome', rot: 'Nome', ph: 'ex.: Treino A – peito e tríceps', obrig: true },
        { c: 'atividade', rot: 'Atividade', ops: NOMES_ATIV, obrig: true },
        { c: 'minutos', rot: 'Duração de costume (min)', num: true, par: true },
        { c: 'local', rot: 'Local', ops: ['Interno', 'Externo'], par: true },
        { c: 'obs', rot: 'Observação', ph: 'opcional' },
      ],
      exercicios: true,
      resumo: (i) => { const n = gruposDe(i.id).length; return [i.atividade, i.minutos ? i.minutos + ' min' : '', i.local, n ? n + (n === 1 ? ' exercício' : ' exercícios') : ''].filter(Boolean).join(' · '); },
      extra: (i) => resumoTreinoEx(i.id) },
    'cad-exercicio': { tabela: 'Cad Exercicios', novo: 'Novo exercício', lista: 'Exercícios cadastrados', busca: true, filtro: 'grupo', ordemFiltro: GRUPOS_MUSC,
      vazio: 'Nenhum exercício cadastrado ainda. Ex.: "Supino reto", "Agachamento livre".',
      campos: [
        { c: 'nome', rot: 'Nome do exercício', ph: 'ex.: Supino reto', obrig: true },
        { c: 'grupo', rot: 'Grupo muscular', ops: GRUPOS_MUSC, obrig: true, par: true },
        { c: 'equipamento', rot: 'Equipamento', ops: EQUIPAMENTOS, par: true },
        { c: 'variacao', rot: 'Variação / posição', ph: 'ex.: Inclinado, unilateral', par: true },
        { c: 'nivel', rot: 'Nível', ops: ['Iniciante', 'Intermediário', 'Avançado'], par: true },
        { c: 'pegada', rot: 'Pegada', ops: PEGADAS, par: true },
        { c: 'obs', rot: 'Observação', ph: 'opcional (dicas de execução, ajuste da máquina…)' },
        { c: 'favorito', rot: 'Favorito (aparece no filtro ★ Favoritos)', check: true },
      ],
      favoritos: true,
      resumo: (i) => [i.variacao ? 'Variação: ' + i.variacao : '', i.pegada ? 'Pegada ' + i.pegada.toLowerCase() : '', i.equipamento, i.nivel].filter(Boolean).join(' · '),
      extra: (i) => i.obs },
    'cad-alimento': { tabela: 'Cad Alimentos', novo: 'Novo alimento', lista: 'Alimentos cadastrados', busca: true, filtro: 'grupo', ordemFiltro: GRUPOS_ALI,
      vazio: 'Nenhum alimento cadastrado ainda.',
      nota: 'Valores por 1 grama do alimento como está no nome (cru, cozido…). Para uma refeição, multiplique pelos gramas: 150 g de arroz branco cozido = 150 × 1,28 = 192 kcal.',
      campos: [
        { c: 'nome', rot: 'Alimento', ph: 'ex.: Arroz integral, cozido', obrig: true },
        { c: 'grupo', rot: 'Grupo', ops: GRUPOS_ALI },
        { c: 'porcao_g', rot: 'Valores para (g)', num: true, ph: '100', padrao: 100, par: true },
        { c: 'kcal', rot: 'Calorias (kcal)', num: true, par: true },
        { c: 'proteina_g', rot: 'Proteína (g)', num: true, par: true },
        { c: 'carbo_g', rot: 'Carboidrato (g)', num: true, par: true },
        { c: 'gordura_g', rot: 'Gordura (g)', num: true, par: true },
        { c: 'fibra_g', rot: 'Fibra (g)', num: true, par: true },
        { c: 'acucar_g', rot: 'Açúcar total (g)', num: true, par: true },
        { c: 'acucar_add_g', rot: 'Açúcar adicionado (g)', num: true, par: true },
        { c: 'fonte', rot: 'Fonte', ph: 'ex.: rótulo da embalagem, TACO' },
      ],
      dica: 'Copie do rótulo ou de uma tabela: informe para quantos gramas são os valores (o rótulo costuma usar a porção ou 100 g). O app converte para valores por grama. Açúcar total inclui o natural do alimento (fruta, leite); o adicionado é o que entrou na receita (açúcar, mel, xarope), e vem separado no rótulo.',
      item: desenharItemAlimento },
    'cad-suplemento': { tabela: 'Cad Suplementos', novo: 'Novo suplemento', lista: 'Suplementos cadastrados', vazio: 'Nenhum suplemento cadastrado ainda.',
      campos: [
        { c: 'nome', rot: 'Suplemento', ph: 'ex.: Creatina', obrig: true },
        { c: 'forma', rot: 'Forma', ops: FORMAS_SUP, par: true },
        { c: 'mg_unidade', rot: 'mg por unidade', num: true, ph: 'ex.: 500', par: true },
        { c: 'unidades_dose', rot: 'Unidades por dose', num: true, ph: '1', padrao: 1, par: true },
        { c: 'horario', rot: 'Quando tomar', ops: HORARIOS, par: true },
        { c: 'obs', rot: 'Observação', ph: 'opcional' },
      ],
      dica: 'Unidade = 1 cápsula, comprimido, medida (pó) ou dose. Para pó, 1 g = 1.000 mg (ex.: 5 g de creatina = 5000 mg).',
      resumo: (i) => [doseSup(i), i.horario].filter(Boolean).join(' · '),
      extra: (i) => i.obs },
  };

  function desenharItemAlimento(i, li) {
    li.classList.add('li-ali');
    const t = el('div', 'item-txt ali');
    t.appendChild(el('span', 'ml', i.nome));
    const g = gramasDaPorcao(i);
    if (g > 0) {
      const grade = el('div', 'nutri');
      NUTRI.forEach(([c, rot, un]) => {
        const v = i[c] === '' || i[c] === undefined ? null : Number(i[c]) / g;
        const d = el('div');
        d.appendChild(el('b', '', v === null ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: c === 'kcal' ? 2 : 3, maximumFractionDigits: c === 'kcal' ? 2 : 3 })));
        d.appendChild(el('small', '', rot + (un ? ' (' + un + ')' : '')));
        grade.appendChild(d);
      });
      t.appendChild(grade);
      const ad = i.acucar_add_g === '' || i.acucar_add_g === undefined ? null : Number(i.acucar_add_g) / g;
      t.appendChild(el('small', 'ali-add', ad === null ? 'Açúcar adicionado: não informado (veja o rótulo)' : ad > 0 ? 'Açúcar adicionado: ' + ad.toLocaleString('pt-BR', { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + ' g por grama' : 'Sem açúcar adicionado'));
    } else {
      t.appendChild(el('small', '', [i.porcao, i.kcal !== '' ? i.kcal + ' kcal' : ''].filter(Boolean).join(' · ') + ' · informe "Valores para (g)" para ver por grama'));
    }
    if (i.fonte) t.appendChild(el('small', 'fonte', 'Fonte: ' + i.fonte));
    li.appendChild(t);
  }
  let editandoCad = null; // item sendo editado

  let editorCad = null;     // exercícios de um treino salvo (Cadastro › Treino)
  let cadBusca = '';        // texto da busca na lista
  let cadFiltro = '';       // grupo escolhido nos filtros
  function limparFormCad() { editandoCad = null; cadBusca = ''; cadFiltro = ''; $('cad-busca').value = ''; $('form-cad').dataset.de = ''; abrirFormCad(false); }
  // o formulário fica fechado; abre no botão "Novo…" ou no "Editar" de um item
  function abrirFormCad(abrir) {
    $('cad-form-box').classList.toggle('escondido', !abrir);
    $('cad-novo').classList.toggle('escondido', !!abrir);
  }
  $('cad-novo').onclick = () => {
    const def = CADASTROS[secao]; if (!def) return;
    editandoCad = null; preencherFormCad(def, null); abrirFormCad(true);
    setTimeout(() => { const c = $('cad-' + def.campos[0].c); if (c) c.focus(); }, 50);
  };

  function montarFormCad(def) {
    const f = $('form-cad');
    if (f.dataset.de === secao) return;
    f.dataset.de = secao; f.innerHTML = '';
    let par = null;
    def.campos.forEach((cp) => {
      const lab = el('label', '', cp.rot);
      let campo;
      if (cp.check) {
        lab.className = 'marcar'; lab.textContent = '';
        campo = el('input'); campo.type = 'checkbox'; campo.id = 'cad-' + cp.c;
        lab.appendChild(campo); lab.appendChild(el('span', '', '★ ' + cp.rot));
        par = null; f.appendChild(lab); return;
      }
      if (cp.ops) {
        campo = el('select'); campo.appendChild(el('option', '', '—')).value = '';
        cp.ops.forEach((o) => campo.appendChild(el('option', '', o)));
      } else {
        campo = el('input'); campo.placeholder = cp.ph || ''; campo.autocomplete = 'off';
        if (cp.num) { campo.type = 'number'; campo.inputMode = 'decimal'; campo.step = 'any'; campo.min = '0'; }
      }
      campo.id = 'cad-' + cp.c;
      lab.appendChild(campo);
      // campos marcados com "par" ficam lado a lado, dois por linha
      if (cp.par) {
        if (!par) { par = el('div', 'duas'); f.appendChild(par); }
        par.appendChild(lab); if (par.children.length === 2) par = null;
      } else { par = null; f.appendChild(lab); }
    });
    if (def.dica) f.appendChild(el('div', 'muted pequeno dica-campo', def.dica));
    if (def.exercicios) { const box = el('div', 'editor-ex'); f.appendChild(box); editorCad = criarEditorEx(box); }
    const bs = el('div', 'form-botoes');
    const salvar = el('button', 'primario', 'Salvar'); salvar.type = 'submit'; salvar.id = 'cad-salvar';
    const cancelar = el('button', 'cinza', 'Cancelar'); cancelar.type = 'button'; cancelar.id = 'cad-cancelar';
    cancelar.onclick = () => { editandoCad = null; preencherFormCad(def, null); abrirFormCad(false); };
    bs.appendChild(salvar); bs.appendChild(cancelar); f.appendChild(bs);
    preencherFormCad(def, null);
  }

  function preencherFormCad(def, item) {
    def.campos.forEach((cp) => {
      let v = item ? item[cp.c] : (cp.padrao !== undefined ? cp.padrao : '');
      if (item && cp.c === 'porcao_g' && !(Number(v) > 0)) v = gramasDaPorcao(item) || '';
      if (cp.check) { $('cad-' + cp.c).checked = v === 'sim'; return; }
      // opção antiga que não está na lista (ex.: equipamento digitado na planilha): entra no fim
      const sel = $('cad-' + cp.c);
      if (cp.ops && v && !cp.ops.includes(String(v)) && !Array.from(sel.options).some((o) => o.value === String(v))) sel.appendChild(el('option', '', String(v)));
      $('cad-' + cp.c).value = v === undefined || v === null ? '' : String(v);
    });
    if (def.exercicios && editorCad) editorCad.set(item ? exerciciosDe(item.id) : []);
    $('cad-rotulo-form').textContent = item ? 'Editar: ' + item.nome : def.novo;
    $('cad-salvar').textContent = item ? 'Salvar alterações' : 'Salvar';
  }

  $('form-cad').addEventListener('submit', (e) => {
    e.preventDefault();
    const def = CADASTROS[secao]; if (!def) return;
    // começa do item antigo para não perder colunas que o formulário não mostra
    const item = Object.assign({}, editandoCad || {}, { id: editandoCad ? editandoCad.id : novoId() });
    for (const cp of def.campos) {
      if (cp.check) { item[cp.c] = $('cad-' + cp.c).checked ? 'sim' : ''; continue; }
      let v = String($('cad-' + cp.c).value).trim();
      if (cp.obrig && !v) { avisar('Preencha: ' + cp.rot); $('cad-' + cp.c).focus(); return; }
      if (cp.num && v !== '') { v = Number(v.replace(',', '.')); if (!(v >= 0)) { avisar(cp.rot + ': número inválido'); return; } }
      item[cp.c] = v;
    }
    if (def.tabela === 'Cad Alimentos') {
      if (!(item.porcao_g > 0)) item.porcao_g = 100;
      item.porcao = item.porcao_g + ' g';
      if (item.acucar_g !== '' && item.carbo_g !== '' && item.acucar_g > item.carbo_g) { avisar('O açúcar faz parte do carboidrato: não pode ser maior que ele'); $('cad-acucar_g').focus(); return; }
      if (item.acucar_add_g !== '' && item.acucar_g !== '' && item.acucar_add_g > item.acucar_g) { avisar('O açúcar adicionado faz parte do açúcar total: não pode ser maior que ele'); $('cad-acucar_add_g').focus(); return; }
    }
    if (def.tabela === 'Cad Suplementos') item.dose = doseSup(item);
    item.registrado_em = new Date().toISOString();
    emLoteDe(() => {
      if (editandoCad) remover(def.tabela, editandoCad.id);
      registrar(def.tabela, item);
      if (def.exercicios && editorCad) salvarExercicios(item.id, editorCad.get());
    });
    const txt = editandoCad ? 'Alterado' : 'Cadastrado';
    editandoCad = null; preencherFormCad(def, null); abrirFormCad(false);
    salvou(txt);
  });

  $('cad-busca').addEventListener('input', () => { cadBusca = $('cad-busca').value; if (cadBusca.trim()) cadFiltro = ''; desenharListaCad(); });
  const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function desenharCadastro() {
    const def = CADASTROS[secao];
    montarFormCad(def);
    $('cad-novo-txt').textContent = def.novo;
    $('cad-rotulo-lista').textContent = def.lista + (listaDe(def.tabela).length ? ' (' + listaDe(def.tabela).length + ')' : '');
    desenharListaCad();
  }

  function desenharListaCad() {
    const def = CADASTROS[secao]; if (!def) return;
    const todos = listaDe(def.tabela).slice();
    // filtros por grupo (só os grupos que têm itens)
    const fbox = $('cad-filtros'); fbox.innerHTML = '';
    const grupos = def.filtro ? def.ordemFiltro.filter((g) => todos.some((i) => i[def.filtro] === g))
      .concat(todos.map((i) => i[def.filtro]).filter((g, k, a) => g && def.ordemFiltro.indexOf(g) < 0 && a.indexOf(g) === k)) : [];
    const FAV = '★ Favoritos';
    const ehFav = (i) => i.favorito === 'sim';
    const chips = (grupos.length >= 2 ? ['Todos'].concat(grupos) : ['Todos']);
    if (def.favoritos) chips.splice(1, 0, FAV);
    if (cadFiltro && cadFiltro !== FAV && grupos.indexOf(cadFiltro) < 0) cadFiltro = '';
    const mostrar = chips.length >= 2 && todos.length > 0;
    fbox.classList.toggle('escondido', !mostrar);
    if (mostrar) chips.forEach((g) => {
      const b = el('button', g === FAV ? 'chip-fav' : '', g === FAV ? FAV + ' (' + todos.filter(ehFav).length + ')' : g); b.type = 'button';
      const ativo = g === 'Todos' ? !cadFiltro : cadFiltro === g;
      b.setAttribute('aria-pressed', String(ativo));
      b.onclick = () => { cadFiltro = g === 'Todos' ? '' : g; desenharListaCad(); };
      fbox.appendChild(b);
    });
    $('cad-busca').classList.toggle('escondido', !def.busca || todos.length < 8);
    $('cad-nota').textContent = def.nota || '';
    $('cad-nota').classList.toggle('escondido', !def.nota || !todos.length);

    const busca = semAcento(cadBusca).trim();
    const itens = todos.filter((i) => (!cadFiltro || (cadFiltro === FAV ? ehFav(i) : i[def.filtro] === cadFiltro))
      && (!busca || busca.split(/\s+/).every((p) => semAcento(i.nome + ' ' + (i.variacao || '') + ' ' + (i.equipamento || '')).indexOf(p) >= 0)))
      .sort((a, b) => {
        if (def.filtro) {
          const ga = def.ordemFiltro.indexOf(a[def.filtro]), gb = def.ordemFiltro.indexOf(b[def.filtro]);
          const d = (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb); if (d) return d;
        }
        return String(a.nome).localeCompare(String(b.nome), 'pt-BR');
      });
    const lista = $('lista-cad'); lista.innerHTML = '';
    if (!todos.length) lista.appendChild(el('li', 'vazio', def.vazio));
    else if (!itens.length) lista.appendChild(el('li', 'vazio', cadFiltro === FAV && !busca ? 'Nenhum favorito ainda. Toque na estrela ☆ de um exercício para marcar.' : 'Nada encontrado.'));
    let grupoAtual = null;
    itens.forEach((i) => {
      // título do grupo quando a lista mostra vários grupos
      if (def.filtro && (!cadFiltro || cadFiltro === FAV) && grupos.length >= 2 && (i[def.filtro] || 'Outros') !== grupoAtual) {
        grupoAtual = i[def.filtro] || 'Outros';
        lista.appendChild(el('li', 'titulo-grupo', grupoAtual));
      }
      const li = el('li');
      if (def.item) def.item(i, li);
      else {
        li.classList.add('li-ali');
        const t = el('div', 'item-txt ali'); t.appendChild(el('span', 'ml', i.nome));
        const r = def.resumo(i); if (r) t.appendChild(el('small', 'resumo', r));
        const x = def.extra && def.extra(i); if (x) t.appendChild(el('small', 'obs-ex', x));
        li.appendChild(t);
      }
      const ac = el('div', 'acoes');
      if (def.favoritos) {
        const st = el('button', 'estrela' + (ehFav(i) ? ' ligada' : ''), ehFav(i) ? '★' : '☆'); st.type = 'button';
        st.setAttribute('aria-label', (ehFav(i) ? 'Tirar dos favoritos: ' : 'Favoritar: ') + i.nome);
        st.setAttribute('aria-pressed', String(ehFav(i)));
        st.onclick = () => {
          const novo = Object.assign({}, i, { favorito: ehFav(i) ? '' : 'sim', registrado_em: new Date().toISOString() });
          if (editandoCad && editandoCad.id === i.id) { editandoCad = novo; $('cad-favorito').checked = novo.favorito === 'sim'; }
          substituirVarios(def.tabela, [novo]);
          salvou(novo.favorito ? 'Favoritado' : 'Tirado dos favoritos');
        };
        ac.appendChild(st);
      }
      const ed = el('button', 'editar', 'Editar'); ed.type = 'button';
      ed.onclick = () => { editandoCad = i; preencherFormCad(def, i); abrirFormCad(true); $('conteudo').scrollTo({ top: 0, behavior: 'smooth' }); };
      const ap = el('button', '', '✕'); ap.type = 'button'; ap.setAttribute('aria-label', 'Apagar ' + i.nome);
      ap.onclick = () => {
        if (!confirm('Apagar "' + i.nome + '"?')) return;
        if (editandoCad && editandoCad.id === i.id) { editandoCad = null; preencherFormCad(def, null); abrirFormCad(false); }
        emLoteDe(() => { if (def.exercicios) removerExercicios(i.id); remover(def.tabela, i.id); }); salvou('Apagado');
      };
      ac.appendChild(ed); ac.appendChild(ap); li.appendChild(ac);
      lista.appendChild(li);
    });
  }

  // Cadastros que já vêm prontos (base.js): entram uma vez na lista de cada pessoa, que pode editar ou apagar.
  // Os ids são fixos, então dois aparelhos que fizerem isso ao mesmo tempo não duplicam a lista.
  function semearCadastros() {
    const B = window.SHAPE_BASE;
    if (!B) return;
    emLoteDe(() => semearExercicios(B));
    if (pref('base_cadastros', '') >= String(B.versao)) return false;
    const agora = new Date().toISOString();
    const slug = (t) => semAcento(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const tem = (tabela, id) => listaDe(tabela).some((x) => x.id === id);
    const ja = Number(pref('base_cadastros', '0')) || 0; // versão que esta pessoa já recebeu
    emLoteDe(() => B.alimentos.forEach((a) => {
      const id = 'base-ali-' + slug(a[0]);
      const add = a[9] === null || a[9] === undefined ? '' : a[9];
      const velho = listaDe('Cad Alimentos').find((x) => x.id === id);
      if (velho) {
        // versão 2: preenche só o açúcar adicionado que ficou vazio (não mexe no que a pessoa editou)
        if ((velho.acucar_add_g === '' || velho.acucar_add_g === undefined) && add !== '') {
          const g = gramasDaPorcao(velho) || 100;
          remover('Cad Alimentos', id);
          registrar('Cad Alimentos', Object.assign({}, velho, { acucar_add_g: Math.round(add * g) / 100 }));
        }
        return;
      }
      if ((a[10] || 1) <= ja) return; // já recebeu este alimento e apagou: não volta
      registrar('Cad Alimentos', { id, nome: a[0], grupo: a[1], porcao: '100 g', porcao_g: 100, kcal: a[2], proteina_g: a[3], carbo_g: a[4],
        acucar_g: a[5], acucar_add_g: add, gordura_g: a[6], fibra_g: a[7], fonte: a[8], registrado_em: agora });
    }));
    if (ja < 1) B.suplementos.forEach((x) => {
      const id = 'base-sup-' + slug(x[0]);
      if (tem('Cad Suplementos', id) || listaDe('Cad Suplementos').some((y) => semAcento(y.nome) === semAcento(x[0]))) return;
      const it = { id, nome: x[0], forma: x[1], mg_unidade: x[2], unidades_dose: x[3], horario: '', obs: x[4], registrado_em: agora };
      it.dose = doseSup(it);
      registrar('Cad Suplementos', it);
    });
    definirPref('base_cadastros', String(B.versao));
    return true;
  }
  // os 336 exercícios da planilha do Fernando (entram uma vez; dá para editar e apagar)
  function semearExercicios(B) {
    if (!B.exercicios || pref('base_exercicios', '') >= String(B.versaoExercicios)) return;
    const agora = new Date().toISOString();
    const recebida = Number(pref('base_exercicios', '0')) || 0; // versão que esta pessoa já recebeu
    const atuais = {}; listaDe('Cad Exercicios').forEach((x) => { atuais[x.id] = x; });
    const novos = [], trocar = [];
    B.exercicios.forEach((e) => {
      const id = 'base-ex-' + e[0], velho = atuais[id];
      if (velho) {
        // versão 2: preenche a variação / posição que ficou vazia (não mexe no que a pessoa editou)
        if (!velho.variacao && e[7]) trocar.push(Object.assign({}, velho, { variacao: e[7] }));
        return;
      }
      if (recebida >= 1) return; // já recebeu a lista e apagou este: não volta
      novos.push({ id, nome: e[2], grupo: e[1], obs: '', registrado_em: agora, variacao: e[7] || '', pegada: e[3], equipamento: e[4], nivel: e[5], categoria: e[6], favorito: '' });
    });
    substituirVarios('Cad Exercicios', trocar);
    novos.forEach((x) => registrar('Cad Exercicios', x));
    definirPref('base_exercicios', String(B.versaoExercicios));
  }

  // ---------- Folha que sobe de baixo (escolher exercícios, alimentos, quantidades) ----------
  let aoFecharFolha = null;
  function abrirFolha(titulo, montar, aoFechar) {
    $('folha-titulo').textContent = titulo;
    const c = $('folha-corpo'); c.innerHTML = ''; c.scrollTop = 0;
    aoFecharFolha = aoFechar || null;
    montar(c);
    $('folha').classList.remove('escondido');
  }
  function fecharFolha() {
    if ($('folha').classList.contains('escondido')) return;
    $('folha').classList.add('escondido'); $('folha-corpo').innerHTML = '';
    const f = aoFecharFolha; aoFecharFolha = null; if (f) f();
    terminouEdicao();
  }
  $('folha-fechar').onclick = fecharFolha;
  $('folha-fundo').onclick = fecharFolha;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharFolha(); });

  // lista com busca e filtro por grupo, usada nas folhas
  // o = { itens, grupo(i), ordem: [grupos], nome(i), detalhe(i), aoTocar(i, li), marca(i) }
  const FAVORITOS = '★ Favoritos';
  function listaComBusca(box, o) {
    const busca = el('input', 'busca'); busca.type = 'search'; busca.placeholder = 'Buscar'; busca.autocomplete = 'off';
    const chips = el('div', 'escolhas filtros');
    const ul = el('ul', 'lista-escolha');
    box.appendChild(busca); box.appendChild(chips); box.appendChild(ul);
    let filtro = '';
    const grupos = o.ordem.filter((g) => o.itens.some((i) => o.grupo(i) === g))
      .concat(o.itens.map(o.grupo).filter((g, k, a) => g && o.ordem.indexOf(g) < 0 && a.indexOf(g) === k));
    function chipsDesenhar() {
      chips.innerHTML = '';
      const lista = grupos.length >= 2 ? ['Todos'].concat(grupos) : ['Todos'];
      if (o.favorito && o.itens.some(o.favorito)) lista.splice(1, 0, FAVORITOS);
      if (lista.length < 2) return;
      lista.forEach((g) => {
        const b = el('button', g === FAVORITOS ? 'chip-fav' : '', g); b.type = 'button';
        b.setAttribute('aria-pressed', String(g === 'Todos' ? !filtro : filtro === g));
        b.onclick = () => { filtro = g === 'Todos' ? '' : g; busca.value = ''; chipsDesenhar(); desenhar(); };
        chips.appendChild(b);
      });
    }
    function desenhar() {
      const q = semAcento(busca.value).trim();
      const lista = o.itens.filter((i) => (!filtro || (filtro === FAVORITOS ? o.favorito(i) : o.grupo(i) === filtro)) && (!q || q.split(/\s+/).every((p) => semAcento(o.nome(i) + ' ' + (o.detalhe(i) || '')).indexOf(p) >= 0)))
        .sort((a, b) => {
          const ga = o.ordem.indexOf(o.grupo(a)), gb = o.ordem.indexOf(o.grupo(b));
          return ((ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb)) || String(o.nome(a)).localeCompare(String(o.nome(b)), 'pt-BR');
        });
      ul.innerHTML = '';
      if (!lista.length) ul.appendChild(el('li', 'vazio', o.itens.length ? 'Nada encontrado.' : (o.vazio || 'Nada cadastrado ainda.')));
      let g0 = null;
      lista.slice(0, 200).forEach((i) => {
        if ((!filtro || filtro === FAVORITOS) && !q && grupos.length > 1 && o.grupo(i) !== g0) { g0 = o.grupo(i); ul.appendChild(el('li', 'titulo-grupo', g0 || 'Outros')); }
        const li = el('li', 'item-clica');
        const t = el('div', 'item-txt'); const nm = t.appendChild(el('span', 'ml', o.nome(i)));
        if (o.favorito && o.favorito(i)) nm.appendChild(el('span', 'fav-nome', ' ★'));
        const d = o.detalhe(i); if (d) t.appendChild(el('small', '', d));
        li.appendChild(t);
        const m = el('span', 'marca-escolha', o.marca ? o.marca(i) : '›'); li.appendChild(m);
        li.onclick = () => o.aoTocar(i, li, m);
        ul.appendChild(li);
      });
      if (lista.length > 200) ul.appendChild(el('li', 'vazio', 'Mostrando 200 de ' + lista.length + '. Use a busca para achar o resto.'));
    }
    busca.addEventListener('input', () => { if (busca.value.trim() && filtro) { filtro = ''; chipsDesenhar(); } desenhar(); });
    chipsDesenhar(); desenhar();
    return { desenhar };
  }

  // ---------- Exercícios de um treino ----------
  // Cada linha da aba é um bloco de séries (aquecimento ou trabalho). Linhas seguidas do mesmo exercício
  // formam um exercício só na tela.
  const exerciciosDe = (paiId) => estado.treinoEx.filter((x) => x.treino_id === paiId).sort((a, b) => a.ordem - b.ordem);
  const tipoSerie = (x) => (x.tipo_serie === 'aquecimento' ? 'aquecimento' : 'trabalho');
  const linhaNova = (tipo, base) => ({ tipo, series: base ? base.series : (tipo === 'aquecimento' ? 1 : 3), repeticoes: base ? base.repeticoes : (tipo === 'aquecimento' ? 15 : 12), carga_kg: base ? base.carga_kg : '' });
  function agruparEx(linhas) {
    const grupos = [];
    linhas.forEach((x) => {
      const ult = grupos[grupos.length - 1];
      const l = { tipo: tipoSerie(x), series: x.series, repeticoes: x.repeticoes, carga_kg: x.carga_kg };
      if (ult && ult.exercicio_id === (x.exercicio_id || '') && ult.exercicio === x.exercicio) ult.linhas.push(l);
      else grupos.push({ exercicio_id: x.exercicio_id || '', exercicio: x.exercicio, grupo: x.grupo, linhas: [l] });
    });
    return grupos;
  }
  const gruposDe = (paiId) => agruparEx(exerciciosDe(paiId));
  function removerExercicios(paiId) { exerciciosDe(paiId).forEach((x) => remover('Treino Exercicios', x.id)); }
  function salvarExercicios(paiId, grupos) {
    removerExercicios(paiId);
    const agora = new Date().toISOString();
    const v = (n) => (n === '' || n === undefined ? '' : n);
    let ordem = 0;
    grupos.forEach((g) => g.linhas.forEach((l) => registrar('Treino Exercicios', {
      id: novoId(), treino_id: paiId, ordem: ++ordem, exercicio_id: g.exercicio_id || '', exercicio: g.exercicio, grupo: g.grupo || '',
      series: v(l.series), repeticoes: v(l.repeticoes), carga_kg: v(l.carga_kg), registrado_em: agora, tipo_serie: l.tipo === 'aquecimento' ? 'aquecimento' : 'trabalho',
    })));
  }
  const nomeExercicio = (e) => e.nome + (e.equipamento ? ' (' + e.equipamento.toLowerCase() + ')' : '');
  const exercicioPorId = (id) => (id ? listaDe('Cad Exercicios').find((e) => e.id === id) : null);
  const detalheExercicio = (e) => [e.variacao, e.pegada ? 'pegada ' + e.pegada.toLowerCase() : '', e.equipamento].filter(Boolean).join(' · ');
  // as séries da última vez que a pessoa fez esse exercício (para já sugerir aquecimento, séries, repetições e carga)
  function ultimoDoExercicio(exId) {
    const ts = {}; estado.treinos.forEach((t) => { ts[t.id] = t.dia + (t.hora || ''); });
    const xs = estado.treinoEx.filter((x) => x.exercicio_id === exId && ts[x.treino_id]).sort((a, b) => (ts[a.treino_id] < ts[b.treino_id] ? 1 : -1));
    if (!xs.length) return null;
    const g = gruposDe(xs[0].treino_id).find((y) => y.exercicio_id === exId);
    return g ? g.linhas : null;
  }
  const resumoEx = (x) => [x.series && x.repeticoes ? x.series + '×' + x.repeticoes : x.series ? x.series + (Number(x.series) === 1 ? ' série' : ' séries') : x.repeticoes ? x.repeticoes + ' rep.' : '',
    x.carga_kg ? '(' + numBR(x.carga_kg) + ' kg)' : ''].filter(Boolean).join(' ');
  // "Supino reto: aquec. 1×15 (20 kg) + 3×10 (40 kg)"
  const resumoGrupo = (g) => {
    const ls = g.linhas.map((l) => (l.tipo === 'aquecimento' ? 'aquec. ' : '') + resumoEx(l)).filter((t) => t.trim()).join(' + ');
    return g.exercicio.replace(/ \(.*\)$/, '') + (ls ? ': ' + ls : '');
  };
  const resumoTreinoEx = (paiId) => gruposDe(paiId).map(resumoGrupo).join(' · ');

  function criarEditorEx(box, aoMudar) {
    const mudou = () => { if (aoMudar) aoMudar(); };
    let itens = [];
    box.innerHTML = '';
    const cab = el('div', 'sub-rotulo'); cab.textContent = 'Exercícios'; cab.appendChild(el('span', 'muted', ' (opcional)'));
    const ul = el('ul', 'lista-ex');
    const add = el('button', 'cinza largo com-icone'); add.type = 'button';
    add.innerHTML = '<svg><use href="#i-mais"/></svg><span>Adicionar exercícios</span>';
    box.appendChild(cab); box.appendChild(ul); box.appendChild(add);
    const campo = (x, c, rot, ph) => {
      const l = el('label', 'mini', rot);
      const i = el('input'); i.type = 'number'; i.inputMode = c === 'carga_kg' ? 'decimal' : 'numeric'; i.min = '0'; i.step = 'any'; i.placeholder = ph;
      i.value = x[c] === '' || x[c] === undefined ? '' : String(x[c]);
      i.addEventListener('input', () => { const v = String(i.value).replace(',', '.'); x[c] = v === '' ? '' : Math.max(0, Number(v)) || 0; mudou(); });
      l.appendChild(i); return l;
    };
    function desenhar() {
      ul.innerHTML = '';
      itens.forEach((x, k) => {
        const li = el('li', 'item-ex');
        const topo = el('div', 'ex-topo');
        topo.appendChild(el('span', 'ex-num', String(k + 1)));
        const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', x.exercicio));
        const cad = exercicioPorId(x.exercicio_id);
        const sub = [x.grupo, cad && cad.variacao, cad && cad.pegada ? 'pegada ' + cad.pegada.toLowerCase() : ''].filter(Boolean).join(' · ');
        if (sub) t.appendChild(el('small', '', sub));
        topo.appendChild(t);
        const ac = el('div', 'acoes');
        if (k > 0) { const up = el('button', '', '↑'); up.type = 'button'; up.setAttribute('aria-label', 'Subir'); up.onclick = () => { itens.splice(k - 1, 0, itens.splice(k, 1)[0]); desenhar(); }; ac.appendChild(up); }
        const ap = el('button', '', '✕'); ap.type = 'button'; ap.setAttribute('aria-label', 'Tirar ' + x.exercicio);
        ap.onclick = () => { itens.splice(k, 1); desenhar(); };
        ac.appendChild(ap); topo.appendChild(ac); li.appendChild(topo);
        // cada bloco de séries: aquecimento ou trabalho, com séries, repetições e carga
        x.linhas.forEach((l, j) => {
          const bloco = el('div', 'ex-linha ' + l.tipo);
          const cabL = el('div', 'ex-linha-cab');
          const seg = el('div', 'seg-serie');
          [['aquecimento', 'Aquecimento'], ['trabalho', 'Trabalho']].forEach(([v, rot]) => {
            const b = el('button', '', rot); b.type = 'button'; b.setAttribute('aria-pressed', String(l.tipo === v));
            b.onclick = () => { l.tipo = v; desenhar(); };
            seg.appendChild(b);
          });
          cabL.appendChild(seg);
          if (x.linhas.length > 1) {
            const tira = el('button', 'tira-linha', 'Tirar'); tira.type = 'button'; tira.setAttribute('aria-label', 'Tirar este bloco de séries');
            tira.onclick = () => { x.linhas.splice(j, 1); desenhar(); };
            cabL.appendChild(tira);
          }
          bloco.appendChild(cabL);
          const nums = el('div', 'ex-nums');
          nums.appendChild(campo(l, 'series', 'Séries', l.tipo === 'aquecimento' ? '1' : '3'));
          nums.appendChild(campo(l, 'repeticoes', 'Repetições', l.tipo === 'aquecimento' ? '15' : '12'));
          nums.appendChild(campo(l, 'carga_kg', 'Carga (kg)', 'opcional'));
          bloco.appendChild(nums);
          li.appendChild(bloco);
        });
        const mais = el('div', 'ex-mais');
        const ma = el('button', 'link', '+ Aquecimento'); ma.type = 'button';
        // aquecimento entra depois dos outros aquecimentos (antes das séries de trabalho)
        ma.onclick = () => { let p = 0; while (p < x.linhas.length && x.linhas[p].tipo === 'aquecimento') p++; x.linhas.splice(p, 0, linhaNova('aquecimento')); desenhar(); };
        const mt = el('button', 'link', '+ Trabalho'); mt.type = 'button';
        mt.onclick = () => { const tr = x.linhas.filter((y) => y.tipo === 'trabalho'); x.linhas.push(linhaNova('trabalho', tr[tr.length - 1])); desenhar(); };
        mais.appendChild(ma); mais.appendChild(mt); li.appendChild(mais);
        ul.appendChild(li);
      });
      add.querySelector('span').textContent = itens.length ? 'Adicionar mais exercícios' : 'Adicionar exercícios';
      mudou();
    }
    add.onclick = () => abrirSeletorEx((e) => {
      const u = ultimoDoExercicio(e.id);
      itens.push({ exercicio_id: e.id, exercicio: nomeExercicio(e), grupo: e.grupo, linhas: u ? u.map((l) => Object.assign({}, l)) : [linhaNova('trabalho')] });
      desenhar();
    }, () => itens.filter((x) => x.exercicio_id).map((x) => x.exercicio_id));
    desenhar();
    return {
      get: () => itens.map((x) => Object.assign({}, x, { linhas: x.linhas.map((l) => Object.assign({}, l)) })),
      // aceita linhas da aba (exerciciosDe) ou exercícios já agrupados
      set: (arr) => { arr = arr || []; itens = arr.length && arr[0].linhas ? arr.map((x) => Object.assign({}, x, { linhas: x.linhas.map((l) => Object.assign({}, l)) })) : agruparEx(arr); desenhar(); },
    };
  }

  // folha para escolher exercícios: cada toque adiciona um; "Pronto" fecha
  function abrirSeletorEx(aoEscolher, jaEscolhidos) {
    let n = 0;
    abrirFolha('Adicionar exercícios', (c) => {
      const ja = jaEscolhidos();
      listaComBusca(c, {
        itens: listaDe('Cad Exercicios'), grupo: (e) => e.grupo || 'Outros', ordem: GRUPOS_MUSC,
        nome: (e) => e.nome, detalhe: detalheExercicio, favorito: (e) => e.favorito === 'sim',
        vazio: 'Nenhum exercício cadastrado. Cadastre em Início › Cadastro › Exercício.',
        marca: (e) => (ja.indexOf(e.id) >= 0 ? '✓' : '+'),
        aoTocar: (e, li, m) => { aoEscolher(e); n++; m.textContent = '✓'; li.classList.add('escolhido'); pronto.textContent = 'Pronto (' + n + (n === 1 ? ' adicionado)' : ' adicionados)'); },
      });
      const pronto = el('button', 'primario largo folha-pronto', 'Pronto'); pronto.type = 'button'; pronto.onclick = fecharFolha;
      c.appendChild(pronto);
    });
  }

  // ---------- Hidratação ----------
  // Meta antiga (V1), digitada à mão: só é usada se a pessoa ainda não preencheu o peso no perfil.
  function metaManualNoDia(dia) {
    const ms = estado.metas.filter((m) => m.modulo === 'agua' && m.tipo === 'diaria' && String(m.valida_desde) <= dia)
      .sort((a, b) => (String(a.valida_desde) + a.registrado_em < String(b.valida_desde) + b.registrado_em ? -1 : 1));
    return ms.length ? Number(ms[ms.length - 1].valor) : META_PADRAO_ML;
  }

  // Meta recomendada trocada pela pessoa só para um dia (aba Metas, tipo "recomendada_dia").
  const alteracoesDoDia = (dia) => estado.metas.filter((m) => m.modulo === 'agua' && m.tipo === 'recomendada_dia' && String(m.valida_desde) === dia)
    .sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));

  // Meta mínima = peso × 30; meta recomendada = peso × 35 + adicional dos treinos do mesmo dia
  // (ou o valor que a pessoa escolheu para aquele dia).
  function metasDoDia(dia) {
    const p = perfilNoDia(dia);
    const a = adicionalPorTreino(dia);
    const m = p
      ? { minima: Math.round(p.peso_kg * 30), recomendada: Math.round(p.peso_kg * 35) + a.ml, adicional: a, peso: p.peso_kg }
      : { minima: metaManualNoDia(dia), recomendada: metaManualNoDia(dia) + a.ml, adicional: a, peso: null };
    m.calculada = m.recomendada;
    const alt = alteracoesDoDia(dia);
    if (alt.length) { m.recomendada = Number(alt[alt.length - 1].valor); m.alterada = true; }
    return m;
  }
  const totalDoDia = (dia) => estado.agua.filter((r) => r.dia === dia).reduce((t, r) => t + r.quantidade_ml, 0);
  const SITUACOES = {
    ruim: { nome: 'Ruim', icone: '✕', cls: 'ruim' },
    bom: { nome: 'Bom', icone: '!', cls: 'bom' },
    excelente: { nome: 'Excelente', icone: '✓', cls: 'excelente' },
    neutro: { nome: '', icone: '•', cls: 'neutro' },
  };
  const situacao = (total, m) => (total >= m.recomendada ? 'excelente' : total >= m.minima ? 'bom' : 'ruim');
  function chip(sit, nome) {
    const s = SITUACOES[sit];
    const c = el('span', 'chip ' + s.cls);
    c.appendChild(el('span', 'chip-ic', s.icone)); c.appendChild(document.createTextNode(nome || s.nome));
    return c;
  }
  // primeiro dia em que a pessoa usou o app (para não contar dias antes disso)
  function primeiroDia() {
    const dias = estado.agua.map((r) => r.dia).filter(Boolean).sort();
    return dias.length ? dias[0] : hoje();
  }

  function descreverAdicional(a) {
    if (!a.treinos.length) return '';
    const tipo = a.cardio ? (a.treinos.some((t) => t.tipo === 'musculacao') ? 'cárdio + musculação' : 'cárdio') : 'musculação';
    return 'Treino de hoje: ' + tipo + ', ' + a.minutos + ' min.';
  }
  const pctTxt = (v) => Math.abs(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';

  function desenharHidratacao() {
    const dia = hoje();
    const m = metasDoDia(dia);
    $('h-minima').textContent = fmt(m.minima);
    $('h-recomendada').textContent = fmt(m.recomendada);
    const kg = m.peso ? m.peso.toLocaleString('pt-BR') + ' kg' : '';
    $('h-conta-min').textContent = m.peso ? kg + ' × 30' : 'meta antiga (sem peso no perfil)';
    $('h-conta-rec').innerHTML = '';
    if (m.alterada) {
      $('h-conta-rec').textContent = 'alterada por você (calculada: ' + fmt(m.calculada) + ')';
    } else {
      [m.peso ? kg + ' × 35' : 'meta antiga', '+', 'Adicional treino = ' + fmt(m.adicional.ml)].forEach((t) => $('h-conta-rec').appendChild(el('div', '', t)));
    }
    $('h-adicional').textContent = descreverAdicional(m.adicional);
    $('h-sem-perfil').classList.toggle('escondido', !!m.peso);
    const ma = $('h-meta-alterada'); ma.innerHTML = ''; ma.className = 'nota-meta';
    if (m.alterada) {
      ma.classList.add('alterada');
      ma.appendChild(document.createTextNode('Meta de hoje alterada para ' + fmt(m.recomendada) + '. '));
      const v = el('button', 'link', 'Voltar à recomendada'); v.onclick = voltarMetaRecomendada; ma.appendChild(v);
    } else {
      ma.textContent = 'A alteração vale só para hoje.';
    }

    // Registros do dia (para desfazer um toque errado)
    const doDia = estado.agua.filter((r) => r.dia === dia).sort((a, b) => (a.registrado_em < b.registrado_em ? 1 : -1));
    const total = doDia.reduce((t, r) => t + r.quantidade_ml, 0);
    $('h-parcial').textContent = fmt(total);
    $('h-qtd-registros').textContent = doDia.length ? '(' + doDia.length + ')' : '';
    const ul = $('lista-insercoes'); ul.innerHTML = '';
    if (!doDia.length) ul.appendChild(el('li', 'vazio', 'Nenhum registro hoje ainda.'));
    doDia.forEach((r) => {
      const li = el('li'); const d = el('div');
      d.appendChild(el('span', 'hora', horaDe(r.registrado_em))); d.appendChild(el('span', 'ml', fmt(r.quantidade_ml)));
      li.appendChild(d);
      const b = el('button', '', '✕'); b.setAttribute('aria-label', 'Apagar');
      b.onclick = () => {
        if (!confirm('Apagar ' + fmt(r.quantidade_ml) + ' das ' + horaDe(r.registrado_em) + '?')) return;
        remover('Agua', r.id); salvou('Apagado');
      };
      li.appendChild(b); ul.appendChild(li);
    });

    desenharTabelaMes();
  }

  // Tabela do mês: consumo de cada dia e quanto ficou acima/abaixo das metas
  function desenharTabelaMes() {
    const sel = $('mes-tabela');
    const atual = hoje().slice(0, 7);
    const meses = [];
    for (let mm = primeiroDia().slice(0, 7); mm <= atual; mm = somaDias(mm + '-28', 7).slice(0, 7)) meses.push(mm);
    if (!meses.length) meses.push(atual);
    const escolhido = meses.indexOf(sel.value) >= 0 ? sel.value : atual;
    if (sel.options.length !== meses.length) {
      sel.innerHTML = '';
      meses.slice().reverse().forEach((mm) => {
        const o = el('option', '', new Date(mm + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '').replace(' de ', '/'));
        o.value = mm; sel.appendChild(o);
      });
    }
    sel.value = escolhido;
    const tb = $('tab-mes'); tb.innerHTML = '';
    const inicio = primeiroDia();
    let d = escolhido + '-01';
    let linhas = 0;
    for (; d.slice(0, 7) === escolhido && d <= hoje(); d = somaDias(d, 1)) {
      if (d < inicio) continue;
      const md = metasDoDia(d); const tot = totalDoDia(d);
      const tr = el('tr', d === hoje() ? 'hoje' : '');
      tr.appendChild(el('td', '', d.slice(8)));
      tr.appendChild(el('td', 't-' + { excelente: 'exc', bom: 'bom', ruim: 'ruim' }[situacao(tot, md)], fmt(tot)));
      [md.minima, md.recomendada].forEach((meta) => {
        const v = meta ? (tot / meta - 1) * 100 : 0;
        const td = el('td', 'var');
        td.appendChild(el('span', v >= 0 ? 'sobe' : 'desce', v >= 0 ? '▲ ' : '▼ '));
        td.appendChild(document.createTextNode(pctTxt(v)));
        tr.appendChild(td);
      });
      tb.appendChild(tr); linhas++;
    }
    if (!linhas) { const tr = el('tr'); const td = el('td', 'vazio', 'Sem registros neste mês.'); td.colSpan = 4; tr.appendChild(td); tb.appendChild(tr); }
  }
  $('mes-tabela').addEventListener('change', desenharTabelaMes);

  function adicionar(valor) {
    const ml = Math.round(Number(valor));
    if (!(ml > 0 && ml <= 5000)) { avisar('Digite uma quantidade entre 1 e 5000 ml'); return; }
    registrar('Agua', { id: novoId(), dia: hoje(), quantidade_ml: ml, registrado_em: new Date().toISOString() });
    salvou('+' + fmt(ml));
  }
  document.querySelectorAll('[data-ml]').forEach((b) => { b.onclick = () => adicionar(b.dataset.ml); });
  $('add-outro').onclick = () => { adicionar($('outro').value); $('outro').value = ''; };
  $('outro').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('add-outro').click(); });

  // Alterar a meta recomendada de hoje (dias que já passaram não mudam mais)
  function alterarMetaHoje() {
    const ml = Math.round(Number($('nova-meta').value));
    if (!(ml >= 500 && ml <= 10000)) { avisar('Digite uma meta entre 500 e 10000 ml'); $('nova-meta').focus(); return; }
    alteracoesDoDia(hoje()).forEach((x) => remover('Metas', x.id));
    registrar('Metas', { id: novoId(), modulo: 'agua', tipo: 'recomendada_dia', valor: ml, unidade: 'ml', valida_desde: hoje(), registrado_em: new Date().toISOString() });
    $('nova-meta').value = ''; $('nova-meta').blur();
    salvou('Meta de hoje: ' + fmt(ml));
  }
  function voltarMetaRecomendada() {
    alteracoesDoDia(hoje()).forEach((x) => remover('Metas', x.id));
    salvou('Voltou para a meta recomendada');
  }
  $('btn-nova-meta').onclick = alterarMetaHoje;
  $('nova-meta').addEventListener('keydown', (e) => { if (e.key === 'Enter') alterarMetaHoje(); });

  // ---------- Tela inicial ----------
  function desenharHome() {
    desenharAlertaEstoque();
    desenharBlocosSonoAlcool();
    const m = metasDoDia(hoje()); const tot = totalDoDia(hoje());
    $('b-agua').textContent = Math.round(tot).toLocaleString('pt-BR') + ' / ' + fmt(m.recomendada);
    $('b-agua-barra').style.width = Math.min(100, m.recomendada ? (tot / m.recomendada) * 100 : 0) + '%';
    const a = adicionalPorTreino(hoje());
    const nsem = estado.treinos.filter((t) => t.dia >= inicioSemana(hoje())).length;
    $('b-treino').textContent = a.treinos.length ? '✓ ' + a.minutos + ' min hoje' : nsem ? nsem + ' na semana' : 'nada hoje';
    const t = totaisDieta(hoje()); const md = metasDia(hoje());
    $('b-dieta').textContent = t.n ? num(t.kcal) + ' kcal · ' + num(t.proteina_g) + ' g prot.' : 'nada hoje';
    $('b-dieta-barra').style.width = (md.proteina ? Math.min(100, (t.proteina_g / md.proteina) * 100) : 0) + '%';
    const sups = listaDe('Cad Suplementos'); const tom = sups.filter((sp) => estado.supDia.some((x) => x.dia === hoje() && x.suplemento_id === sp.id)).length;
    $('b-sup').textContent = sups.length ? tom + ' de ' + sups.length + ' hoje' : 'nada cadastrado';
    $('b-sup-barra').style.width = (sups.length ? (tom / sups.length) * 100 : 0) + '%';
  }

  // ---------- Metas do dia (proteína, fibra, treino e calorias) ----------
  // Proteína: 1,6 g/kg (Morton et al., 2018; ISSN: 1,4 a 2,0 g/kg). Fibra: Institute of Medicine (2005), 38 g homens / 25 g mulheres
  // até 50 anos, 30 g / 21 g depois. Treino: OMS (2020), 150 min/semana. Gasto: TMB de Mifflin-St Jeor (1990) × 1,2 + calorias ativas dos treinos.
  const prefNum = (c) => { const v = pref(c, ''); return v === '' ? null : Number(v); };
  function fibraPadrao(p) {
    if (!p || !p.sexo) return 30;
    const mais50 = Number(p.idade) > 50;
    return p.sexo === 'Feminino' ? (mais50 ? 21 : 25) : (mais50 ? 30 : 38);
  }
  function tmbDe(p) {
    if (!p || !(p.peso_kg > 0) || !(p.altura_cm > 0) || !(p.idade > 0) || !p.sexo) return null;
    return 10 * p.peso_kg + 6.25 * p.altura_cm - 5 * p.idade + (p.sexo === 'Masculino' ? 5 : -161);
  }
  function metasDia(dia) {
    const p = perfilNoDia(dia);
    const gkg = prefNum('meta_proteina_gkg') || 1.6;
    const tmb = tmbDe(p);
    const ativas = estado.treinos.filter((t) => t.dia === dia).reduce((a, t) => a + (Number(t.kcal_ativas) || 0), 0);
    return {
      perfil: p, gkg,
      proteina: p && p.peso_kg ? Math.round(p.peso_kg * gkg) : null,
      fibra: prefNum('meta_fibra_g') || fibraPadrao(p),
      treinoMin: prefNum('meta_treino_min') === null ? 150 : prefNum('meta_treino_min'),
      tmb: tmb ? Math.round(tmb) : null, ativas,
      gasto: tmb ? Math.round(tmb * 1.2 + ativas) : null,
    };
  }
  const NUTS = ['kcal', 'proteina_g', 'carbo_g', 'acucar_g', 'acucar_add_g', 'gordura_g', 'fibra_g'];
  function totaisDieta(dia) {
    const r = { n: 0 }; NUTS.forEach((c) => { r[c] = 0; });
    estado.refeicoes.filter((x) => x.dia === dia).forEach((x) => { r.n++; NUTS.forEach((c) => { r[c] += Number(x[c]) || 0; }); });
    // bebidas alcoólicas: as calorias entram no total do dia (para comparar com o gasto)
    r.alcool_kcal = kcalAlcoolDia(dia); r.kcal += r.alcool_kcal;
    return r;
  }
  const minutosSemana = (dia) => { const ini = inicioSemana(dia); return estado.treinos.filter((t) => t.dia >= ini && t.dia <= dia).reduce((a, t) => a + (Number(t.minutos) || 0), 0); };
  const sitPct = (v, meta) => (!meta ? null : v >= meta ? 'excelente' : v >= meta * 0.8 ? 'bom' : 'ruim');
  // saldo de calorias: o que é bom depende do objetivo
  function sitSaldo(saldo, p) {
    const obj = p && p.objetivo;
    const deficit = saldo < -100, superavit = saldo > 100;
    const nome = deficit ? 'Déficit' : superavit ? 'Superávit' : 'Equilíbrio';
    let cls = 'neutro';
    if (obj === 'Emagrecimento') cls = deficit ? 'excelente' : superavit ? 'ruim' : 'bom';
    else if (obj === 'Hipertrofia') cls = superavit ? 'excelente' : deficit ? 'bom' : 'excelente';
    return { nome, cls };
  }
  const kcalTxt = (v) => num(Math.round(v)) + ' kcal';

  // seletor de dia (‹ data ›) das telas de dieta e suplementação
  const diaTela = { dieta: hoje(), suplementacao: hoje(), sono: hoje(), alcool: hoje() };
  function desenharSeletorDia(qual) {
    const box = document.querySelector('[data-dia-de="' + qual + '"]');
    if (diaTela[qual] > hoje()) diaTela[qual] = hoje();
    box.innerHTML = '';
    const d = diaTela[qual];
    const ant = el('button', 'cinza quadradinho', '‹'); ant.type = 'button'; ant.setAttribute('aria-label', 'Dia anterior');
    ant.onclick = () => { diaTela[qual] = somaDias(d, -1); desenhar(); };
    const prox = el('button', 'cinza quadradinho', '›'); prox.type = 'button'; prox.setAttribute('aria-label', 'Próximo dia'); prox.disabled = d >= hoje();
    prox.onclick = () => { diaTela[qual] = somaDias(d, 1); desenhar(); };
    const meio = el('label', 'dia-meio');
    const nome = d === hoje() ? 'Hoje' : d === somaDias(hoje(), -1) ? 'Ontem' : semanaDe(d);
    meio.appendChild(el('b', '', nome + ', ' + new Date(d + 'T12:00:00').toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' }).replace('.', '')));
    const inp = el('input'); inp.type = 'date'; inp.max = hoje(); inp.value = d; inp.className = 'dia-escondido'; inp.setAttribute('aria-label', 'Escolher dia');
    inp.addEventListener('change', () => { if (inp.value) { diaTela[qual] = inp.value; desenhar(); } });
    meio.appendChild(inp);
    box.appendChild(ant); box.appendChild(meio); box.appendChild(prox);
  }

  // ---------- Dieta: refeições do dia ----------
  const REFEICOES = ['Café da manhã', 'Lanche da manhã', 'Almoço', 'Lanche da tarde', 'Pré-treino', 'Pós-treino', 'Jantar', 'Ceia'];
  const refeicoesVazias = {}; // refeição criada agora, ainda sem alimento: { dia: [nomes] }
  const porGrama = (a, c) => { const g = gramasDaPorcao(a); return g > 0 && a[c] !== '' && a[c] !== undefined ? Number(a[c]) / g : 0; };

  function quadroNutri(box, t, metas) {
    box.innerHTML = '';
    const grade = el('div', 'resumo-nutri');
    const item = (rot, v, un, meta, cls) => {
      const d = el('div', 'rn' + (cls ? ' ' + cls : ''));
      d.appendChild(el('small', '', rot));
      d.appendChild(el('b', '', num(v, v < 10 && un === 'g' ? 1 : 0) + (un ? ' ' + un : '')));
      if (meta) {
        d.appendChild(el('small', 'rn-meta', 'meta ' + num(meta) + (un ? ' ' + un : '')));
        const b = el('i', 'mini-barra'); const f = el('i'); f.style.width = Math.min(100, (v / meta) * 100) + '%';
        f.className = 'enche-' + (sitPct(v, meta) || 'ruim'); b.appendChild(f); d.appendChild(b);
      }
      grade.appendChild(d);
    };
    item('Calorias', t.kcal, 'kcal', null, 'destaque');
    if (t.alcool_kcal) grade.lastChild.appendChild(el('small', 'rn-meta', 'inclui ' + num(t.alcool_kcal) + ' de álcool'));
    item('Proteína', t.proteina_g, 'g', metas.proteina);
    item('Fibra', t.fibra_g, 'g', metas.fibra);
    item('Carboidrato', t.carbo_g, 'g');
    item('Açúcar', t.acucar_g, 'g');
    { const cel = grade.lastChild; const lim = metas.gasto ? Math.round(metas.gasto * 0.1 / 4) : null;
      const adv = num(t.acucar_add_g, t.acucar_add_g < 10 ? 1 : 0);
      cel.appendChild(el('small', 'rn-meta', lim ? 'adicionado ' + adv + ' de ' + lim + ' g' : 'adicionado ' + adv + ' g'));
      if (lim) { const b = el('i', 'mini-barra'); const f = el('i'); f.style.width = Math.min(100, (t.acucar_add_g / lim) * 100) + '%';
        f.className = 'enche-' + (t.acucar_add_g <= lim * 0.5 ? 'excelente' : t.acucar_add_g <= lim ? 'bom' : 'ruim'); b.appendChild(f); cel.appendChild(b); } }
    item('Gordura', t.gordura_g, 'g');
    box.appendChild(grade);
    const linha = el('div', 'saldo-linha');
    if (metas.gasto) {
      const saldo = t.kcal - metas.gasto;
      linha.appendChild(el('span', '', 'Gasto estimado ' + kcalTxt(metas.gasto)));
      if (t.n) { const sc = sitSaldo(saldo, metas.perfil); const c = chip(sc.cls, sc.nome + ' de ' + kcalTxt(Math.abs(saldo))); linha.appendChild(c); }
    } else {
      const b = el('button', 'link', 'Preencha sexo, idade e altura no Perfil'); b.type = 'button'; b.onclick = () => irPara('perfil');
      linha.appendChild(el('span', '', 'Para calcular o gasto do dia: ')); linha.appendChild(b);
    }
    box.appendChild(linha);
  }

  function desenharDieta() {
    desenharSeletorDia('dieta');
    const dia = diaTela.dieta;
    const linhas = estado.refeicoes.filter((x) => x.dia === dia);
    quadroNutri($('d-resumo'), totaisDieta(dia), metasDia(dia));
    // refeições do dia, na ordem do dia
    const nomes = [];
    linhas.slice().sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1)).forEach((x) => { if (nomes.indexOf(x.refeicao) < 0) nomes.push(x.refeicao); });
    (refeicoesVazias[dia] || []).forEach((n) => { if (nomes.indexOf(n) < 0) nomes.push(n); });
    const ordem = (n) => { const i = REFEICOES.indexOf(n); return i < 0 ? 50 : i; };
    nomes.sort((a, b) => ordem(a) - ordem(b));
    const box = $('d-refeicoes'); box.innerHTML = '';
    nomes.forEach((n) => {
      const doRef = linhas.filter((x) => x.refeicao === n).sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));
      const tot = doRef.reduce((a, x) => a + (Number(x.kcal) || 0), 0);
      const prot = doRef.reduce((a, x) => a + (Number(x.proteina_g) || 0), 0);
      const rot = el('div', 'rotulo'); rot.appendChild(el('span', '', n));
      rot.appendChild(el('span', 'rot-extra', doRef.length ? kcalTxt(tot) + ' · ' + num(prot, 0) + ' g prot.' : ''));
      box.appendChild(rot);
      const card = el('section', 'card card-lista');
      const ul = el('ul');
      if (!doRef.length) ul.appendChild(el('li', 'vazio', 'Nenhum alimento ainda.'));
      doRef.forEach((x) => {
        const li = el('li', 'item-clica');
        const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', x.alimento));
        t.appendChild(el('small', '', num(x.gramas) + ' g · ' + kcalTxt(x.kcal) + ' · P ' + num(x.proteina_g, 1) + ' g · C ' + num(x.carbo_g, 1) + ' g · G ' + num(x.gordura_g, 1) + ' g'));
        li.appendChild(t); li.appendChild(el('span', 'marca-escolha', '›'));
        li.onclick = () => abrirQuantidade({ linha: x });
        ul.appendChild(li);
      });
      card.appendChild(ul);
      const add = el('button', 'cinza largo com-icone'); add.type = 'button'; add.innerHTML = '<svg><use href="#i-mais"/></svg><span>Alimento</span>';
      add.onclick = () => abrirSeletorAlimento(n);
      card.appendChild(add);
      box.appendChild(card);
    });
    // botões para criar refeição
    const tipos = $('d-tipos'); tipos.innerHTML = '';
    REFEICOES.filter((n) => nomes.indexOf(n) < 0).concat(['Outra…']).forEach((n) => {
      const b = el('button', '', '+ ' + n); b.type = 'button';
      b.onclick = () => (n === 'Outra…' ? abrirOutraRefeicao() : novaRefeicao(n));
      tipos.appendChild(b);
    });
  }
  function novaRefeicao(n) {
    const dia = diaTela.dieta;
    refeicoesVazias[dia] = (refeicoesVazias[dia] || []).concat([n]);
    desenhar();
    abrirSeletorAlimento(n);
  }
  function abrirOutraRefeicao() {
    abrirFolha('Nova refeição', (c) => {
      const f = el('form', 'formulario');
      const l = el('label', '', 'Nome da refeição'); const i = el('input'); i.placeholder = 'ex.: Lanche da noite'; i.maxLength = 30; l.appendChild(i); f.appendChild(l);
      const b = el('button', 'primario', 'Criar e escolher alimentos'); b.type = 'submit'; f.appendChild(b);
      f.onsubmit = (e) => { e.preventDefault(); const n = i.value.trim(); if (!n) { i.focus(); return; } fecharFolha(); novaRefeicao(n); };
      c.appendChild(f); setTimeout(() => i.focus(), 60);
    });
  }
  function abrirSeletorAlimento(refeicao) {
    abrirFolha(refeicao + ': escolha o alimento', (c) => {
      listaComBusca(c, {
        itens: listaDe('Cad Alimentos'), grupo: (a) => a.grupo || 'Outros', ordem: GRUPOS_ALI,
        nome: (a) => a.nome, detalhe: (a) => { const k = porGrama(a, 'kcal'); return k ? num(k * 100) + ' kcal · ' + num(porGrama(a, 'proteina_g') * 100, 1) + ' g prot. em 100 g' : 'sem valores por grama'; },
        vazio: 'Nenhum alimento cadastrado. Cadastre em Início › Cadastro › Dieta.',
        aoTocar: (a) => abrirQuantidade({ alimento: a, refeicao }),
      });
    });
  }
  // quantidade em gramas de um alimento (novo ou já registrado)
  function abrirQuantidade(o) {
    const x = o.linha;
    const a = x ? listaDe('Cad Alimentos').find((y) => y.id === x.alimento_id) : o.alimento;
    // por grama: do registro (mantém o valor da época) ou do cadastro
    const pg = {};
    NUTS.forEach((c) => { pg[c] = x ? (x.gramas ? (Number(x[c]) || 0) / x.gramas : 0) : porGrama(a, c); });
    // açúcar adicionado sem informação (cadastro antigo ou rótulo não informado)
    const semAdd = x ? (x.acucar_add_g === '' || x.acucar_add_g === undefined) && !!a && (a.acucar_add_g === '' || a.acucar_add_g === undefined)
      : (a.acucar_add_g === '' || a.acucar_add_g === undefined);
    if (x && (x.acucar_add_g === '' || x.acucar_add_g === undefined) && a && a.acucar_add_g !== '' && a.acucar_add_g !== undefined) pg.acucar_add_g = porGrama(a, 'acucar_add_g');
    const nome = x ? x.alimento : a.nome;
    abrirFolha(x ? x.refeicao : o.refeicao, (c) => {
      c.appendChild(el('div', 'qtd-nome', nome));
      const f = el('form', 'formulario');
      const l = el('label', '', 'Quantidade (g)');
      const i = el('input'); i.type = 'number'; i.inputMode = 'decimal'; i.min = '1'; i.step = 'any'; i.value = x ? String(x.gramas) : ''; i.placeholder = '0';
      l.appendChild(i); f.appendChild(l);
      // como na hidratação: cada toque SOMA à quantidade (ex.: +100 +30 +5 = 135 g)
      const rap = el('div', 'botoes botoes-soma');
      [5, 10, 30, 50, 100].forEach((g) => {
        const b = el('button', 'cinza', '+' + g + ' g'); b.type = 'button';
        b.onclick = () => { const atual = Number(String(i.value).replace(',', '.')) || 0; i.value = String(Math.round((atual + g) * 10) / 10); prev(); };
        rap.appendChild(b);
      });
      const zera = el('button', 'cinza zerar', 'Zerar'); zera.type = 'button'; zera.onclick = () => { i.value = ''; prev(); };
      rap.appendChild(zera);
      f.appendChild(rap);
      const pv = el('div', 'nutri'); f.appendChild(pv);
      function prev() {
        const g = Number(String(i.value).replace(',', '.')) || 0;
        pv.innerHTML = '';
        [['kcal', 'Calorias', 'kcal'], ['proteina_g', 'Proteína', 'g'], ['carbo_g', 'Carboidrato', 'g'], ['acucar_g', 'Açúcar', 'g'], ['gordura_g', 'Gordura', 'g'], ['fibra_g', 'Fibra', 'g']].forEach(([cc, rot, un]) => {
          const d = el('div'); d.appendChild(el('b', '', num(pg[cc] * g, cc === 'kcal' ? 0 : 1)));
          d.appendChild(el('small', '', rot + ' (' + un + ')'));
          if (cc === 'acucar_g') d.appendChild(el('small', 'add', semAdd ? 'adicionado: ?' : num(pg.acucar_add_g * g, 1) + ' adicionado'));
          pv.appendChild(d);
        });
      }
      i.addEventListener('input', prev); prev();
      const bs = el('div', 'form-botoes');
      const ok = el('button', 'primario', x ? 'Salvar' : 'Adicionar'); ok.type = 'submit'; bs.appendChild(ok);
      if (x) {
        const ap = el('button', 'cinza perigo', 'Apagar'); ap.type = 'button';
        ap.onclick = () => { remover('Refeicoes', x.id); fecharFolha(); salvou('Alimento tirado'); };
        bs.appendChild(ap);
      } else {
        const v = el('button', 'cinza', 'Voltar'); v.type = 'button'; v.onclick = () => abrirSeletorAlimento(o.refeicao); bs.appendChild(v);
      }
      f.appendChild(bs);
      f.onsubmit = (e) => {
        e.preventDefault();
        const g = Math.round((Number(String(i.value).replace(',', '.')) || 0) * 10) / 10;
        if (!(g > 0 && g <= 5000)) { avisar('Informe a quantidade em gramas'); i.focus(); return; }
        const linha = { id: x ? x.id : novoId(), dia: x ? x.dia : diaTela.dieta, refeicao: x ? x.refeicao : o.refeicao, alimento_id: x ? x.alimento_id : a.id, alimento: nome, gramas: g, registrado_em: x ? x.registrado_em : new Date().toISOString() };
        NUTS.forEach((cc) => { linha[cc] = Math.round(pg[cc] * g * 10) / 10; });
        if (semAdd) linha.acucar_add_g = '';
        emLoteDe(() => { if (x) remover('Refeicoes', x.id); registrar('Refeicoes', linha); });
        fecharFolha();
        salvou(x ? 'Quantidade alterada' : nome.split(',')[0] + ' · ' + num(g) + ' g');
      };
      c.appendChild(f);
      if (x) setTimeout(() => { i.focus(); i.select(); }, 80); // novo: começa do zero e a pessoa soma pelos botões
    });
  }

  // ---------- Suplementação: doses do dia ----------
  const unidadesSel = {}; // quantas unidades a pessoa vai marcar (− / +) por suplemento
  function desenharSuplementacao() {
    desenharSeletorDia('suplementacao');
    const dia = diaTela.suplementacao;
    const sups = listaDe('Cad Suplementos').slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
    const doses = estado.supDia.filter((x) => x.dia === dia);
    const tomados = sups.filter((sp) => doses.some((x) => x.suplemento_id === sp.id)).length;
    const r = $('s-resumo'); r.innerHTML = '';
    const big = el('div', 'sup-resumo');
    big.appendChild(el('b', '', tomados + ' de ' + sups.length));
    big.appendChild(el('span', '', sups.length === 1 ? 'suplemento tomado' : 'suplementos tomados'));
    r.appendChild(big);
    const barra = el('i', 'mini-barra larga'); const f = el('i'); f.style.width = (sups.length ? (tomados / sups.length) * 100 : 0) + '%'; f.className = 'enche-' + (sitPct(tomados, sups.length) || 'ruim'); barra.appendChild(f); r.appendChild(barra);

    const box = $('s-lista'); box.innerHTML = '';
    if (!sups.length) { box.appendChild(el('section', 'card vazio-card', 'Nenhum suplemento cadastrado ainda.')); return; }
    const grupos = HORARIOS.concat(['']);
    grupos.forEach((h) => {
      const doH = sups.filter((sp) => (HORARIOS.indexOf(sp.horario) >= 0 ? sp.horario : '') === h);
      if (!doH.length) return;
      box.appendChild(el('div', 'rotulo', h || 'Sem horário definido'));
      const card = el('section', 'card card-lista'); const ul = el('ul');
      doH.forEach((sp) => {
        const li = el('li', 'li-sup');
        const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', sp.nome)); t.appendChild(el('small', '', doseSup(sp) || 'dose não informada'));
        t.appendChild(linhaEstoque(sp));
        li.appendChild(t);
        const meus = doses.filter((x) => x.suplemento_id === sp.id);
        const ac = el('div', 'sup-acoes');
        if (meus.length) {
          meus.forEach((x) => {
            const u = UNID_FORMA[sp.forma] || ['unidade', 'unidades'];
            const tag = el('span', 'tomado', '✓ ' + num(x.unidades) + ' ' + u[x.unidades === 1 ? 0 : 1] + (x.mg ? ' · ' + num(x.mg) + ' mg' : '') + ' · ' + horaDe(x.registrado_em));
            const des = el('button', '', '✕'); des.type = 'button'; des.setAttribute('aria-label', 'Desfazer');
            des.onclick = () => { remover('Suplementos Dia', x.id); salvou('Dose desfeita'); };
            const w = el('div', 'tomado-linha'); w.appendChild(tag); w.appendChild(des); ac.appendChild(w);
          });
        } else {
          const n0 = unidadesSel[sp.id] || Number(sp.unidades_dose) || 1;
          const step = el('div', 'passo');
          const menos = el('button', '', '−'); menos.type = 'button'; menos.setAttribute('aria-label', 'Menos');
          const qt = el('span', '', String(n0));
          const mais = el('button', '', '+'); mais.type = 'button'; mais.setAttribute('aria-label', 'Mais');
          menos.onclick = () => { unidadesSel[sp.id] = Math.max(1, n0 - 1); desenhar(); };
          mais.onclick = () => { unidadesSel[sp.id] = Math.min(20, n0 + 1); desenhar(); };
          step.appendChild(menos); step.appendChild(qt); step.appendChild(mais);
          const tomar = el('button', 'primario pequeno-btn', 'Tomar'); tomar.type = 'button';
          tomar.onclick = () => {
            registrar('Suplementos Dia', { id: novoId(), dia, horario: sp.horario || '', suplemento_id: sp.id, suplemento: sp.nome, unidades: n0, mg: (Number(sp.mg_unidade) || 0) * n0, registrado_em: new Date().toISOString() });
            delete unidadesSel[sp.id];
            salvou(sp.nome + ' tomado');
          };
          ac.appendChild(step); ac.appendChild(tomar);
        }
        li.appendChild(ac); ul.appendChild(li);
      });
      card.appendChild(ul); box.appendChild(card);
    });
  }

  // ---------- Sono ----------
  // Faixas de horas por noite: National Sleep Foundation (Hirshkowitz et al., 2015): 14–17 anos 8–10 h, 18–64 anos 7–9 h,
  // 65+ 7–8 h. AASM/SRS (Watson et al., 2015): adultos, 7 h ou mais. Meta padrão = meio da faixa; mínima = começo da faixa.
  // Nota da noite: escala de 5 pontos do Diário de Sono de Consenso (Carney et al., 2012).
  const NOTAS_SONO = ['Muito ruim', 'Ruim', 'Regular', 'Boa', 'Muito boa'];
  const horasTxt = (h) => { if (!(h > 0)) return '—'; const m = Math.round(h * 60); return Math.floor(m / 60) + 'h' + (m % 60 ? dd(m % 60) : ''); };
  function metaSono(dia) {
    const p = perfilNoDia(dia || hoje()); const idade = p && Number(p.idade);
    const faixa = idade && idade < 18 ? [8, 10] : idade >= 65 ? [7, 8] : [7, 9];
    const escolhida = prefNum('meta_sono_h');
    return { minima: faixa[0], maxima: faixa[1], meta: escolhida || (faixa[0] + faixa[1]) / 2, padrao: (faixa[0] + faixa[1]) / 2, escolhida: !!escolhida };
  }
  const sonoDoDia = (dia) => { const l = estado.sono.filter((x) => x.dia === dia).sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1)); return l.length ? l[l.length - 1] : null; };
  const sitSono = (h, m) => (!(h > 0) ? null : h >= m.meta ? 'excelente' : h >= m.minima ? 'bom' : 'ruim');
  function horasEntre(de, ate) {
    if (!de || !ate) return null;
    const [h1, m1] = de.split(':').map(Number), [h2, m2] = ate.split(':').map(Number);
    let min = (h2 * 60 + m2) - (h1 * 60 + m1); if (min <= 0) min += 1440;
    return Math.round(min / 15) / 4; // arredonda para 15 min
  }
  (function montarNotasSono() {
    const box = $('sn-nota');
    NOTAS_SONO.forEach((n, k) => {
      const b = el('button', 'n' + (k + 1), String(k + 1)); b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('aria-label', n); b.dataset.v = k + 1;
      b.onclick = () => marcarNotaSono(Number(box.dataset.v) === k + 1 ? '' : k + 1);
      box.appendChild(b);
    });
  })();
  function marcarNotaSono(v) {
    $('sn-nota').dataset.v = v || '';
    $('sn-nota').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.v) === Number(v))));
    $('sn-nota-txt').textContent = v ? v + ' · ' + NOTAS_SONO[v - 1] : 'toque para avaliar';
  }
  let sonoDiaForm = null;
  function preencherFormSono(dia) {
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#form-sono') && sonoDiaForm === dia) return;
    sonoDiaForm = dia;
    const r = sonoDoDia(dia);
    ['deitou', 'acordou', 'horas', 'nota_relogio', 'despertares', 'obs'].forEach((c) => { $('sn-' + c).value = r && r[c] !== '' && r[c] !== undefined ? String(r[c]) : ''; });
    $('sn-horas').dataset.manual = r && r.horas && horasEntre(r.deitou, r.acordou) !== r.horas ? '1' : '';
    marcarNotaSono(r && r.nota ? Number(r.nota) : '');
    $('sn-relogio').open = !!(r && (r.nota_relogio !== '' || r.despertares !== ''));
    $('sn-salvar').textContent = r ? 'Salvar alterações' : 'Salvar noite';
    $('sn-apagar').classList.toggle('escondido', !r);
  }
  function calcHorasSono() {
    if ($('sn-horas').dataset.manual && $('sn-horas').value) return;
    const h = horasEntre($('sn-deitou').value, $('sn-acordou').value);
    if (h) $('sn-horas').value = String(h);
  }
  $('sn-deitou').addEventListener('change', calcHorasSono);
  $('sn-acordou').addEventListener('change', calcHorasSono);
  $('sn-horas').addEventListener('input', () => { $('sn-horas').dataset.manual = $('sn-horas').value ? '1' : ''; });
  $('form-sono').addEventListener('submit', (e) => {
    e.preventDefault();
    const dia = diaTela.sono;
    const h = Number(String($('sn-horas').value).replace(',', '.')) || 0;
    const nota = Number($('sn-nota').dataset.v) || '';
    if ($('sn-horas').value && !(h > 0 && h <= 24)) { avisar('Horas de sono: entre 0 e 24'); $('sn-horas').focus(); return; }
    if (!h && !nota) { avisar('Informe as horas de sono ou a nota da noite'); return; }
    const nr = String($('sn-nota_relogio').value).trim(), dp = String($('sn-despertares').value).trim();
    if (nr && !(Number(nr) >= 0 && Number(nr) <= 100)) { avisar('Pontuação do relógio: de 0 a 100'); return; }
    const novo = { id: novoId(), dia, deitou: $('sn-deitou').value, acordou: $('sn-acordou').value, horas: h || '', nota,
      nota_relogio: nr === '' ? '' : Math.round(Number(nr)), despertares: dp === '' ? '' : Math.max(0, Math.round(Number(dp))), obs: $('sn-obs').value.trim(), registrado_em: new Date().toISOString() };
    const antigos = estado.sono.filter((x) => x.dia === dia);
    emLoteDe(() => { antigos.forEach((x) => remover('Sono', x.id)); registrar('Sono', novo); });
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    sonoDiaForm = null;
    salvou('Noite salva' + (h ? ' · ' + horasTxt(h) : ''));
  });
  $('sn-apagar').onclick = () => {
    const dia = diaTela.sono;
    if (!confirm('Apagar o registro desta noite?')) return;
    emLoteDe(() => estado.sono.filter((x) => x.dia === dia).forEach((x) => remover('Sono', x.id)));
    sonoDiaForm = null; salvou('Noite apagada');
  };
  ['input', 'change'].forEach((ev) => $('form-meta-sono').addEventListener(ev, () => $('sn-meta-salvar').classList.remove('escondido')));
  $('form-meta-sono').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = String($('sn-meta').value).replace(',', '.').trim();
    if (v && !(Number(v) >= 4 && Number(v) <= 12)) { avisar('Meta de sono: entre 4 e 12 horas'); return; }
    if (v !== pref('meta_sono_h', '')) definirPref('meta_sono_h', v);
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    $('sn-meta-salvar').classList.add('escondido'); salvou('Meta de sono salva');
  });
  function desenharSono() {
    desenharSeletorDia('sono');
    const dia = diaTela.sono; const m = metaSono(dia); const r = sonoDoDia(dia);
    $('sn-rotulo-form').textContent = 'Noite de ' + semanaDe(somaDias(dia, -1)) + ' para ' + semanaDe(dia) + ' (' + diaCurto(dia) + ')';
    const box = $('sn-resumo'); box.innerHTML = '';
    const big = el('div', 'sup-resumo');
    big.appendChild(el('b', '', r && r.horas ? horasTxt(r.horas) : '—'));
    big.appendChild(el('span', '', r ? (r.nota ? 'noite ' + NOTAS_SONO[r.nota - 1].toLowerCase() : 'sem nota') : 'noite ainda não registrada'));
    const sit = r ? sitSono(r.horas, m) : null;
    if (sit) big.appendChild(chip(sit, sit === 'excelente' ? 'Meta batida' : sit === 'bom' ? 'Dentro da faixa' : 'Pouco sono'));
    box.appendChild(big);
    const barra = el('i', 'mini-barra larga'); const f = el('i'); f.style.width = Math.min(100, r && r.horas ? (r.horas / m.meta) * 100 : 0) + '%'; f.className = 'enche-' + (sit || 'ruim'); barra.appendChild(f); box.appendChild(barra);
    box.appendChild(el('div', 'muted pequeno', 'Meta ' + horasTxt(m.meta) + ' · mínima ' + horasTxt(m.minima) + ' (faixa de ' + m.minima + ' a ' + m.maxima + ' h para a sua idade)'));
    preencherFormSono(dia);
    if (!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#form-meta-sono'))) {
      $('sn-meta').value = pref('meta_sono_h', ''); $('sn-meta').placeholder = String(m.padrao).replace('.', ',');
      $('sn-meta-salvar').classList.add('escondido');
    }
    $('sn-meta-dica').textContent = 'Em branco = ' + horasTxt(m.padrao) + ', o meio da faixa recomendada para a sua idade' + (perfilNoDia(dia) && perfilNoDia(dia).idade ? '' : ' (informe a idade no Perfil; sem ela uso 18 a 64 anos)') + '.';
    const tb = $('sn-tab'); tb.innerHTML = '';
    let soma = 0, n = 0, somaNota = 0, nNota = 0;
    for (let i = 0; i < 7; i++) {
      const d = somaDias(hoje(), -i); const x = sonoDoDia(d); const md = metaSono(d);
      const tr = el('tr', d === dia ? 'hoje' : '');
      tr.appendChild(el('td', '', i === 0 ? 'hoje' : semanaDe(d) + ' ' + diaCurto(d)));
      const s2 = x ? sitSono(x.horas, md) : null;
      tr.appendChild(el('td', 'num' + (s2 ? ' t-' + { excelente: 'exc', bom: 'bom', ruim: 'ruim' }[s2] : ''), x && x.horas ? horasTxt(x.horas) : '—'));
      tr.appendChild(el('td', 'num', x && x.nota ? x.nota + ' · ' + NOTAS_SONO[x.nota - 1].toLowerCase() : '—'));
      tr.appendChild(el('td', 'num', x && x.nota_relogio !== '' && x.nota_relogio !== undefined ? String(x.nota_relogio) : '—'));
      tr.onclick = () => { diaTela.sono = d; sonoDiaForm = null; desenhar(); };
      tb.appendChild(tr);
      if (x && x.horas) { soma += x.horas; n++; } if (x && x.nota) { somaNota += x.nota; nNota++; }
    }
    $('sn-media').textContent = n || nNota ? 'Média: ' + (n ? horasTxt(soma / n) + ' por noite' : '') + (n && nNota ? ' · ' : '') + (nNota ? 'nota ' + numBR(somaNota / nNota, 1) : '') + '. Toque numa noite para ver ou mudar.'
      : 'Registre suas noites para ver a média. Toque numa noite para preencher.';
  }

  // ---------- Álcool ----------
  // Dose padrão = 10 g de álcool puro (adotada pelo Brasil em dez/2024, igual à OMS). Etanol (g) = ml × teor × 0,789.
  // Calorias por 100 ml: USDA FoodData Central (cerveja comum 43; vinho tinto 85; vinho branco 82; destilado 40% ≈ 231 kcal/100 g
  // ≈ 220/100 ml). Caipirinha: 50 ml de cachaça + ~20 g de açúcar + limão ≈ 200 kcal em 250 ml. "Outra": só o álcool, 7,1 kcal/g.
  const DOSE_G = 10;
  const BEBIDAS = [
    { nome: 'Cerveja lata', ml: 350, teor: 5, k: 43 }, { nome: 'Cerveja long neck', ml: 355, teor: 5, k: 43 },
    { nome: 'Chope', ml: 300, teor: 5, k: 43 }, { nome: 'Cerveja 600 ml', ml: 600, teor: 5, k: 43 },
    { nome: 'Vinho tinto', ml: 150, teor: 13, k: 85 }, { nome: 'Vinho branco / espumante', ml: 150, teor: 12, k: 82 },
    { nome: 'Destilado (dose)', ml: 50, teor: 40, k: 220, obs: 'cachaça, vodca, uísque, gin' },
    { nome: 'Caipirinha', ml: 250, teor: 8, k: 80 }, { nome: 'Drink / coquetel', ml: 200, teor: 10, k: 90 },
    { nome: 'Outra', ml: '', teor: '', k: null },
  ];
  const etanolDe = (ml, teor) => Math.round((Number(ml) || 0) * (Number(teor) || 0) / 100 * 0.789 * 10) / 10;
  const metaAlcool = () => { const v = prefNum('meta_alcool_doses'); return v === null ? 3 : v; };
  function semanaAlcool(dia) {
    const ini = inicioSemana(dia), fim = somaDias(ini, 6);
    const l = estado.alcool.filter((x) => x.dia >= ini && x.dia <= fim);
    return { ini, fim, doses: l.reduce((a, x) => a + (Number(x.doses) || 0), 0), kcal: l.reduce((a, x) => a + (Number(x.kcal) || 0), 0), g: l.reduce((a, x) => a + (Number(x.etanol_g) || 0), 0), n: l.length };
  }
  const sitAlcool = (doses, meta) => (doses > meta ? 'ruim' : meta > 0 && doses >= meta * 0.8 && doses > 0 ? 'bom' : 'excelente');
  const kcalAlcoolDia = (dia) => estado.alcool.filter((x) => x.dia === dia).reduce((a, x) => a + (Number(x.kcal) || 0), 0);
  const dosesDia = (dia) => estado.alcool.filter((x) => x.dia === dia).reduce((a, x) => a + (Number(x.doses) || 0), 0);

  function abrirBebida(b, linha) {
    abrirFolha(linha ? linha.bebida : b.nome, (c) => {
      const f = el('form', 'formulario');
      let n = linha ? Number(linha.quantidade) || 1 : 1;
      const lq = el('label', '', 'Quantas'); const step = el('div', 'passo passo-grande');
      const menos = el('button', '', '−'); menos.type = 'button'; const qt = el('span', '', String(n)); const mais = el('button', '', '+'); mais.type = 'button';
      menos.onclick = () => { n = Math.max(1, n - 1); qt.textContent = n; prev(); }; mais.onclick = () => { n = Math.min(30, n + 1); qt.textContent = n; prev(); };
      step.appendChild(menos); step.appendChild(qt); step.appendChild(mais); lq.appendChild(step); f.appendChild(lq);
      const duas = el('div', 'duas');
      const lm = el('label', '', 'Cada uma (ml)'); const im = el('input'); im.type = 'number'; im.inputMode = 'numeric'; im.min = '1'; im.value = linha ? String(linha.ml) : String(b.ml); im.placeholder = 'ex.: 350'; lm.appendChild(im);
      const lt = el('label', '', 'Teor alcoólico (%)'); const it = el('input'); it.type = 'number'; it.inputMode = 'decimal'; it.step = 'any'; it.min = '0'; it.max = '96'; it.value = linha ? String(linha.teor_pct) : String(b.teor); it.placeholder = 'veja o rótulo'; lt.appendChild(it);
      duas.appendChild(lm); duas.appendChild(lt); f.appendChild(duas);
      const lk = el('label', '', 'Calorias (total)'); const ik = el('input'); ik.type = 'number'; ik.inputMode = 'numeric'; ik.min = '0'; lk.appendChild(ik); f.appendChild(lk);
      let kcalManual = false;
      if (linha) ik.value = String(linha.kcal);
      ik.addEventListener('input', () => { kcalManual = ik.value !== ''; prev(); });
      const lh = el('label', '', 'Hora'); const ih = el('input'); ih.type = 'time'; const d0 = new Date(); ih.value = linha ? linha.hora : dd(d0.getHours()) + ':' + dd(d0.getMinutes()); lh.appendChild(ih); f.appendChild(lh);
      const pv = el('div', 'nutri tres'); f.appendChild(pv);
      const kcalCalc = () => { const ml = Number(im.value) || 0; return b && b.k ? Math.round(b.k * ml / 100 * n) : Math.round(etanolDe(ml * n, it.value) * 7.1); };
      function prev() {
        const g = etanolDe((Number(im.value) || 0) * n, it.value);
        if (!kcalManual) ik.value = String(kcalCalc());
        ik.placeholder = String(kcalCalc());
        pv.innerHTML = '';
        [[numBR(g, 1) + ' g', 'Álcool puro'], [numBR(g / DOSE_G, 1), 'Doses (10 g)'], [num(Number(ik.value) || 0) + ' kcal', 'Calorias']].forEach(([v, rot]) => { const d = el('div'); d.appendChild(el('b', '', v)); d.appendChild(el('small', '', rot)); pv.appendChild(d); });
      }
      if (linha && Math.abs(Number(linha.kcal) - kcalCalc()) > 1) kcalManual = true; // a pessoa tinha mudado as calorias à mão
      [im, it].forEach((x) => x.addEventListener('input', prev)); prev();
      if (b && !b.k) f.appendChild(el('div', 'muted pequeno dica-campo', 'Para "Outra", as calorias contam só o álcool (7,1 kcal por grama). Se a bebida tem açúcar, aumente as calorias.'));
      const bs = el('div', 'form-botoes');
      const ok = el('button', 'primario', linha ? 'Salvar' : 'Adicionar'); ok.type = 'submit'; bs.appendChild(ok);
      if (linha) { const ap = el('button', 'cinza perigo', 'Apagar'); ap.type = 'button'; ap.onclick = () => { remover('Alcool', linha.id); fecharFolha(); salvou('Bebida apagada'); }; bs.appendChild(ap); }
      f.appendChild(bs);
      f.onsubmit = (e) => {
        e.preventDefault();
        const ml = Math.round(Number(im.value) || 0), teor = Number(String(it.value).replace(',', '.'));
        if (!(ml > 0 && ml <= 5000)) { avisar('Informe o volume em ml'); im.focus(); return; }
        if (!(teor >= 0 && teor <= 96) || it.value === '') { avisar('Informe o teor alcoólico (%)'); it.focus(); return; }
        const g = etanolDe(ml * n, teor);
        const nova = { id: linha ? linha.id : novoId(), dia: linha ? linha.dia : diaTela.alcool, hora: ih.value, bebida: linha ? linha.bebida : b.nome, ml, teor_pct: teor,
          etanol_g: g, doses: Math.round(g / DOSE_G * 100) / 100, kcal: Math.round(Number(ik.value) || kcalCalc()), registrado_em: linha ? linha.registrado_em : new Date().toISOString(), quantidade: n };
        emLoteDe(() => { if (linha) remover('Alcool', linha.id); registrar('Alcool', nova); });
        fecharFolha(); salvou((n > 1 ? n + '× ' : '') + nova.bebida + ' · ' + numBR(nova.doses, 1) + ' dose' + (nova.doses >= 2 ? 's' : ''));
      };
      c.appendChild(f);
    });
  }
  function quadroSemanaAlcool(box, dia) {
    const w = semanaAlcool(dia); const meta = metaAlcool(); const sit = sitAlcool(w.doses, meta);
    box.innerHTML = '';
    const big = el('div', 'sup-resumo');
    big.appendChild(el('b', '', numBR(w.doses, 1) + ' de ' + numBR(meta, 1)));
    big.appendChild(el('span', '', 'doses na semana (' + diaCurto(w.ini) + ' a ' + diaCurto(w.fim) + ')'));
    big.appendChild(chip(sit, sit === 'ruim' ? 'Acima da meta' : sit === 'bom' ? 'Perto do limite' : 'Dentro da meta'));
    box.appendChild(big);
    const barra = el('i', 'mini-barra larga'); const f = el('i'); f.style.width = Math.min(100, meta ? (w.doses / meta) * 100 : (w.doses ? 100 : 0)) + '%'; f.className = 'enche-' + sit; barra.appendChild(f); box.appendChild(barra);
    box.appendChild(el('div', 'muted pequeno', numBR(w.g, 0) + ' g de álcool · ' + kcalTxt(w.kcal) + ' na semana' + (w.doses > meta ? ' · passou ' + numBR(w.doses - meta, 1) + ' dose(s) da meta' : meta > w.doses ? ' · ainda cabem ' + numBR(meta - w.doses, 1) : '')));
  }
  function desenharAlcool() {
    const dia = diaTela.alcool;
    quadroSemanaAlcool($('al-semana'), dia);
    desenharSeletorDia('alcool');
    const bx = $('al-bebidas'); bx.innerHTML = '';
    BEBIDAS.forEach((b) => { const x = el('button', '', '+ ' + b.nome); x.type = 'button'; x.onclick = () => abrirBebida(b); bx.appendChild(x); });
    const l = estado.alcool.filter((x) => x.dia === dia).sort((a, b) => ((a.hora || '') < (b.hora || '') ? -1 : 1));
    $('al-rotulo-dia').textContent = 'Bebidas do dia' + (l.length ? ' · ' + numBR(dosesDia(dia), 1) + ' doses · ' + kcalTxt(kcalAlcoolDia(dia)) : '');
    const ul = $('al-lista'); ul.innerHTML = '';
    if (!l.length) ul.appendChild(el('li', 'vazio', 'Nenhuma bebida neste dia.'));
    l.forEach((x) => {
      const li = el('li', 'item-clica');
      const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', (x.quantidade > 1 ? x.quantidade + '× ' : '') + x.bebida));
      t.appendChild(el('small', '', [x.hora, num(x.ml) + ' ml a ' + numBR(x.teor_pct, 1) + '%', numBR(x.etanol_g, 1) + ' g de álcool', numBR(x.doses, 1) + ' dose' + (x.doses >= 2 ? 's' : ''), kcalTxt(x.kcal)].filter(Boolean).join(' · ')));
      li.appendChild(t); li.appendChild(el('span', 'marca-escolha', '›'));
      li.onclick = () => abrirBebida(BEBIDAS.find((b) => b.nome === x.bebida) || BEBIDAS[BEBIDAS.length - 1], x);
      ul.appendChild(li);
    });
    if (!(document.activeElement && document.activeElement.closest && document.activeElement.closest('#form-meta-alcool'))) {
      $('al-meta').value = pref('meta_alcool_doses', ''); $('al-meta').placeholder = '3'; $('al-meta-salvar').classList.add('escondido');
    }
  }
  ['input', 'change'].forEach((ev) => $('form-meta-alcool').addEventListener(ev, () => $('al-meta-salvar').classList.remove('escondido')));
  $('form-meta-alcool').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = String($('al-meta').value).replace(',', '.').trim();
    if (v && !(Number(v) >= 0 && Number(v) <= 100)) { avisar('Meta: de 0 a 100 doses por semana'); return; }
    if (v !== pref('meta_alcool_doses', '')) definirPref('meta_alcool_doses', v);
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    $('al-meta-salvar').classList.add('escondido'); salvou('Meta de álcool salva');
  });

  function desenharBlocosSonoAlcool() {
    const ontem = sonoDoDia(hoje()); const m = metaSono(hoje());
    $('b-sono').textContent = ontem ? (ontem.horas ? horasTxt(ontem.horas) : '') + (ontem.horas && ontem.nota ? ' · ' : '') + (ontem.nota ? NOTAS_SONO[ontem.nota - 1].toLowerCase() : '') : 'registre a noite';
    const bs = $('b-sono-barra'); bs.style.width = Math.min(100, ontem && ontem.horas ? (ontem.horas / m.meta) * 100 : 0) + '%';
    bs.className = ontem && ontem.horas ? 'enche-' + sitSono(ontem.horas, m) : '';
    const w = semanaAlcool(hoje()); const meta = metaAlcool();
    $('b-alcool').textContent = numBR(w.doses, 1) + ' de ' + numBR(meta, 1) + ' doses/sem.';
    const ba = $('b-alcool-barra'); ba.style.width = Math.min(100, meta ? (w.doses / meta) * 100 : (w.doses ? 100 : 0)) + '%';
    ba.className = 'enche-' + sitAlcool(w.doses, meta);
  }

  // ---------- Estoque de suplementos ----------
  // Pó com mg por medida: o estoque é em gramas (5 g de creatina = 5000 mg). O resto: em unidades (cápsulas, doses…).
  // Estoque atual = último "definir" (ou a primeira compra) + compras depois − doses tomadas depois. 100% = o que havia logo
  // depois da última compra ou correção; abaixo de 20% o Início avisa.
  const unidadeEstoque = (sp) => (sp.forma === 'Pó' && Number(sp.mg_unidade) > 0 ? 'g' : 'un');
  const nomeUnidade = (sp, n) => { if (unidadeEstoque(sp) === 'g') return 'g'; const u = UNID_FORMA[sp.forma] || ['unidade', 'unidades']; return u[Math.abs(n - 1) < 1e-9 ? 0 : 1]; };
  const qtdEstoque = (sp, v) => numBR(v, unidadeEstoque(sp) === 'g' ? (v < 10 ? 1 : 0) : (v % 1 ? 1 : 0)) + ' ' + nomeUnidade(sp, v);
  const LIMITE_ESTOQUE = 0.2;
  function consumoDose(sp, x) { return unidadeEstoque(sp) === 'g' ? (Number(x.mg) || 0) / 1000 : Number(x.unidades) || 0; }
  function consumoEntre(sp, de, ate) {
    return estado.supDia.filter((x) => x.suplemento_id === sp.id && x.registrado_em >= de && (!ate || x.registrado_em < ate)).reduce((a, x) => a + consumoDose(sp, x), 0);
  }
  function estoqueDe(sp) {
    const es = estado.estoqueSup.filter((e) => e.suplemento_id === sp.id).sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));
    if (!es.length) return null;
    let k = -1; es.forEach((e, j) => { if (e.tipo === 'definir') k = j; });
    const ini = k >= 0 ? k : 0;
    let nivel = Number(es[ini].quantidade) || 0, ref = nivel, t = es[ini].registrado_em;
    es.slice(ini + 1).forEach((e) => {
      nivel = Math.max(0, nivel - consumoEntre(sp, t, e.registrado_em)) + (Number(e.quantidade) || 0);
      ref = nivel; t = e.registrado_em;
    });
    const atual = Math.max(0, nivel - consumoEntre(sp, t, null));
    // consumo por dia: média dos últimos 14 dias; sem doses nesse tempo, a dose do cadastro (1 por dia)
    const desde = new Date(Date.now() - 14 * 86400000).toISOString();
    const recente = consumoEntre(sp, desde, null) / 14;
    const doseCad = unidadeEstoque(sp) === 'g' ? (Number(sp.mg_unidade) || 0) * (Number(sp.unidades_dose) || 1) / 1000 : Number(sp.unidades_dose) || 1;
    const porDia = recente > 0 ? recente : doseCad;
    return { atual, ref, pct: ref > 0 ? atual / ref : null, dias: porDia > 0 ? Math.floor(atual / porDia) : null, unidade: unidadeEstoque(sp), entradas: es };
  }
  const estoqueBaixo = () => listaDe('Cad Suplementos').map((sp) => ({ sp, e: estoqueDe(sp) })).filter((o) => o.e && o.e.pct !== null && o.e.pct < LIMITE_ESTOQUE);

  function linhaEstoque(sp) {
    const e = estoqueDe(sp);
    const w = el('div', 'estoque-linha');
    const b = el('button', 'link', e ? 'Estoque' : '+ Controlar estoque'); b.type = 'button';
    b.onclick = () => abrirEstoque(sp);
    if (e) {
      const baixo = e.pct !== null && e.pct < LIMITE_ESTOQUE;
      w.classList.toggle('baixo', baixo);
      w.appendChild(el('span', 'est-txt', (e.atual <= 0 ? 'Acabou' : qtdEstoque(sp, e.atual)) + (e.pct !== null ? ' · ' + Math.round(e.pct * 100) + '%' : '') +
        (e.atual > 0 && e.dias !== null ? ' · ≈ ' + e.dias + (e.dias === 1 ? ' dia' : ' dias') : '')));
      const barra = el('i', 'mini-barra'); const f = el('i'); f.style.width = Math.min(100, (e.pct || 0) * 100) + '%';
      f.className = 'enche-' + (e.pct === null ? 'neutro' : e.pct < LIMITE_ESTOQUE ? 'ruim' : e.pct < 0.4 ? 'bom' : 'excelente');
      barra.appendChild(f); w.appendChild(barra);
    }
    w.appendChild(b);
    return w;
  }

  function abrirEstoque(sp) {
    const un = unidadeEstoque(sp);
    abrirFolha('Estoque: ' + sp.nome, (c) => {
      const e = estoqueDe(sp);
      const topo = el('div', 'est-topo');
      topo.appendChild(el('b', '', e ? (e.atual <= 0 ? 'Acabou' : qtdEstoque(sp, e.atual)) : 'Sem controle ainda'));
      topo.appendChild(el('small', 'muted', e ? (e.pct !== null ? Math.round(e.pct * 100) + '% do que havia na última compra' : '') + (e.atual > 0 && e.dias !== null ? ' · dura cerca de ' + e.dias + (e.dias === 1 ? ' dia' : ' dias') : '')
        : 'Diga quanto você tem e o app desconta cada dose tomada.'));
      c.appendChild(topo);
      if (sp.forma === 'Pó' && !(Number(sp.mg_unidade) > 0)) {
        c.appendChild(el('div', 'muted pequeno dica-campo alerta', 'Para controlar em gramas, informe no cadastro quantos mg tem cada medida (ex.: creatina 5 g = 5000 mg). Até lá, o estoque é contado em medidas.'));
      }
      const f = el('form', 'formulario');
      const l = el('label', '', e ? 'Comprei mais (' + (un === 'g' ? 'gramas' : nomeUnidade(sp, 2)) + ')' : 'Quanto tenho agora (' + (un === 'g' ? 'gramas' : nomeUnidade(sp, 2)) + ')');
      const i = el('input'); i.type = 'number'; i.inputMode = 'decimal'; i.min = '0'; i.step = 'any'; i.placeholder = un === 'g' ? 'ex.: 300' : 'ex.: 60';
      l.appendChild(i); f.appendChild(l);
      const rap = el('div', 'botoes botoes-soma');
      (un === 'g' ? [50, 100, 250, 300, 500, 1000] : [10, 30, 60, 90, 120, 180]).forEach((q) => {
        const b = el('button', 'cinza', '+' + numBR(q, 0) + (un === 'g' ? ' g' : '')); b.type = 'button';
        b.onclick = () => { i.value = String((Number(String(i.value).replace(',', '.')) || 0) + q); };
        rap.appendChild(b);
      });
      f.appendChild(rap);
      const bs = el('div', 'form-botoes');
      const ok = el('button', 'primario', e ? 'Adicionar ao estoque' : 'Começar a controlar'); ok.type = 'submit'; bs.appendChild(ok);
      f.appendChild(bs);
      const grava = (tipo, q) => {
        registrar('Estoque Suplementos', { id: novoId(), suplemento_id: sp.id, tipo, quantidade: q, unidade: un, registrado_em: new Date().toISOString(), obs: '' });
        fecharFolha(); salvou(tipo === 'definir' ? 'Estoque corrigido' : 'Estoque: +' + qtdEstoque(sp, q));
      };
      f.onsubmit = (ev) => {
        ev.preventDefault();
        const q = Math.round((Number(String(i.value).replace(',', '.')) || 0) * 100) / 100;
        if (!(q > 0 && q <= 100000)) { avisar('Informe a quantidade'); i.focus(); return; }
        grava(e ? 'adicionar' : 'definir', q);
      };
      c.appendChild(f);
      if (e) {
        // corrigir: quando a conta do app não bate com o pote
        const f2 = el('form', 'formulario espaco-cima');
        const l2 = el('label', '', 'Corrigir: tenho exatamente');
        const w2 = el('div', 'linha sem-margem');
        const i2 = el('input'); i2.type = 'number'; i2.inputMode = 'decimal'; i2.min = '0'; i2.step = 'any'; i2.placeholder = numBR(e.atual, 1);
        const b2 = el('button', 'cinza', 'Corrigir'); b2.type = 'submit';
        w2.appendChild(i2); w2.appendChild(b2); l2.appendChild(w2); f2.appendChild(l2);
        f2.onsubmit = (ev) => {
          ev.preventDefault();
          const v = String(i2.value).replace(',', '.').trim(); const q = Math.round((Number(v) || 0) * 100) / 100;
          if (v === '' || !(q >= 0)) { avisar('Informe quanto tem agora'); i2.focus(); return; }
          grava('definir', q);
        };
        c.appendChild(f2);
        c.appendChild(el('div', 'sub-rotulo', 'Histórico'));
        const ul = el('ul');
        e.entradas.slice().reverse().slice(0, 12).forEach((x) => {
          const li = el('li');
          const t = el('div', 'item-txt'); t.appendChild(el('span', 'ml', (x.tipo === 'definir' ? 'Corrigido para ' : 'Comprei +') + qtdEstoque(sp, Number(x.quantidade) || 0)));
          t.appendChild(el('small', '', new Date(x.registrado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })));
          li.appendChild(t);
          const ap = el('button', '', '✕'); ap.type = 'button'; ap.setAttribute('aria-label', 'Apagar este registro de estoque');
          ap.onclick = () => { if (!confirm('Apagar este registro do estoque?')) return; remover('Estoque Suplementos', x.id); fecharFolha(); salvou('Registro apagado'); abrirEstoque(sp); };
          li.appendChild(ap); ul.appendChild(li);
        });
        c.appendChild(ul);
        const parar = el('button', 'link perigo centro-bloco', 'Parar de controlar o estoque'); parar.type = 'button';
        parar.onclick = () => {
          if (!confirm('Parar de controlar o estoque de ' + sp.nome + '? O histórico do estoque é apagado; as doses tomadas continuam.')) return;
          emLoteDe(() => e.entradas.forEach((x) => remover('Estoque Suplementos', x.id))); fecharFolha(); salvou('Estoque desligado');
        };
        c.appendChild(parar);
      }
      if (!e) setTimeout(() => i.focus(), 80);
    });
  }

  // aviso no Início: suplementos abaixo de 20%
  function desenharAlertaEstoque() {
    const box = $('alerta-estoque');
    const baixos = moduloAtivo('suplementacao') ? estoqueBaixo() : [];
    box.classList.toggle('escondido', !baixos.length);
    box.innerHTML = '';
    if (!baixos.length) return;
    const t = el('span');
    t.appendChild(el('b', '', baixos.length === 1 ? 'Estoque baixo: ' : 'Estoques baixos: '));
    t.appendChild(document.createTextNode(baixos.map((o) => o.sp.nome + ' (' + (o.e.atual <= 0 ? 'acabou' : qtdEstoque(o.sp, o.e.atual)) + ')').join(', ')));
    box.appendChild(t);
    const b = el('button', 'link', 'Ver'); b.type = 'button'; b.onclick = () => irPara('suplementacao'); box.appendChild(b);
  }

  // ---------- Painel: metas de hoje ----------
  function cartaoMeta(box, o) {
    const c = el('button', 'card meta-card'); c.type = 'button';
    if (o.ir) c.onclick = () => irPara(o.ir);
    const topo = el('div', 'meta-topo');
    topo.innerHTML = '<svg><use href="#i-' + o.ic + '"/></svg>';
    topo.appendChild(el('span', '', o.titulo));
    c.appendChild(topo);
    const lv = el('div', 'meta-linha'); lv.appendChild(el('span', 'meta-valor', o.valor));
    if (o.sit) lv.appendChild(chip(o.sit.cls || o.sit, o.sit.nome));
    c.appendChild(lv);
    if (o.sub) c.appendChild(el('div', 'meta-sub', o.sub));
    if (o.pct !== undefined && o.pct !== null) {
      const b = el('i', 'mini-barra larga'); const f = el('i'); f.style.width = Math.min(100, o.pct * 100) + '%';
      f.className = 'enche-' + (o.sit ? (o.sit.cls || o.sit) : 'neutro'); b.appendChild(f); c.appendChild(b);
    }
    box.appendChild(c);
  }
  function desenharMetasPainel() {
    const dia = hoje(); const m = metasDia(dia); const at = modulosAtivos();
    const box = $('painel-metas'); box.innerHTML = '';
    if (at.indexOf('hidratacao') >= 0) {
      const ma = metasDoDia(dia); const tot = totalDoDia(dia);
      cartaoMeta(box, { ic: 'agua', titulo: 'Água', ir: 'hidratacao', valor: fmt(tot), sub: 'de ' + fmt(ma.recomendada) + ' (mínima ' + fmt(ma.minima) + ')',
        pct: ma.recomendada ? tot / ma.recomendada : 0, sit: situacao(tot, ma) });
    }
    if (at.indexOf('treino') >= 0) {
      const ms = minutosSemana(dia); const hojeMin = estado.treinos.filter((t) => t.dia === dia).reduce((a, t) => a + (Number(t.minutos) || 0), 0);
      // compara com o esperado até hoje (ex.: quarta-feira = 3/7 da meta da semana)
      const diasSem = ((new Date(dia + 'T12:00:00').getDay() + 6) % 7) + 1;
      const esperado = m.treinoMin * diasSem / 7;
      const sitT = ms >= m.treinoMin ? 'excelente' : (sitPct(ms, esperado) || 'excelente');
      cartaoMeta(box, { ic: 'treino', titulo: 'Treino (semana)', ir: 'treino', valor: num(ms) + ' min',
        sub: 'meta ' + num(m.treinoMin) + ' min · ' + (ms >= m.treinoMin ? 'meta batida!' : sitT === 'excelente' ? 'no ritmo' : 'faltam ' + num(m.treinoMin - ms) + ' min'),
        pct: m.treinoMin ? ms / m.treinoMin : 1, sit: { cls: sitT, nome: sitT === 'excelente' ? (ms >= m.treinoMin ? 'Batida' : 'No ritmo') : sitT === 'bom' ? 'Quase' : 'Atrasado' } });
    }
    if (at.indexOf('dieta') >= 0) {
      const t = totaisDieta(dia);
      cartaoMeta(box, { ic: 'dieta', titulo: 'Proteína', ir: 'dieta', valor: num(t.proteina_g) + ' g',
        sub: m.proteina ? 'de ' + num(m.proteina) + ' g (' + num(m.gkg, 1) + ' g por kg)' : 'informe o peso no Perfil', pct: m.proteina ? t.proteina_g / m.proteina : null, sit: m.proteina ? sitPct(t.proteina_g, m.proteina) : null });
      cartaoMeta(box, { ic: 'dieta', titulo: 'Fibra', ir: 'dieta', valor: num(t.fibra_g) + ' g', sub: 'de ' + num(m.fibra) + ' g', pct: t.fibra_g / m.fibra, sit: sitPct(t.fibra_g, m.fibra) });
      if (m.gasto && t.n) {
        const saldo = t.kcal - m.gasto; const sc = sitSaldo(saldo, m.perfil);
        cartaoMeta(box, { ic: 'dieta', titulo: 'Calorias', ir: 'dieta', valor: (saldo > 0 ? '+' : saldo < 0 ? '−' : '') + kcalTxt(Math.abs(saldo)),
          sub: 'comeu ' + kcalTxt(t.kcal) + ' · gasto estimado ' + kcalTxt(m.gasto) + (m.ativas ? ' (' + kcalTxt(m.ativas) + ' de treino)' : ''), sit: sc });
      } else {
        cartaoMeta(box, { ic: 'dieta', titulo: 'Calorias', ir: m.gasto ? 'dieta' : 'perfil', valor: t.n ? kcalTxt(t.kcal) : '—',
          sub: !m.gasto ? 'Preencha sexo, idade e altura no Perfil para calcular o gasto do dia' : 'Registre as refeições para ver se está em déficit ou superávit' });
      }
    }
    if (at.indexOf('sono') >= 0) {
      const r = sonoDoDia(dia); const ms = metaSono(dia); const st = r ? sitSono(r.horas, ms) : null;
      cartaoMeta(box, { ic: 'sono', titulo: 'Sono (última noite)', ir: 'sono', valor: r && r.horas ? horasTxt(r.horas) : '—',
        sub: 'meta ' + horasTxt(ms.meta) + ' (mínima ' + horasTxt(ms.minima) + ')' + (r && r.nota ? ' · nota ' + r.nota + ' de 5' : r ? '' : ' · registre a noite'),
        pct: r && r.horas ? r.horas / ms.meta : null, sit: st ? { cls: st, nome: st === 'excelente' ? 'Meta' : st === 'bom' ? 'Na faixa' : 'Pouco' } : null });
    }
    if (at.indexOf('alcool') >= 0) {
      const w = semanaAlcool(dia); const meta = metaAlcool(); const sa = sitAlcool(w.doses, meta);
      cartaoMeta(box, { ic: 'alcool', titulo: 'Álcool (semana)', ir: 'alcool', valor: numBR(w.doses, 1) + ' doses',
        sub: 'máximo ' + numBR(meta, 1) + ' · ' + kcalTxt(w.kcal) + ' na semana', pct: meta ? w.doses / meta : (w.doses ? 1 : 0),
        sit: { cls: sa, nome: sa === 'ruim' ? 'Acima' : sa === 'bom' ? 'Perto' : 'Dentro' } });
    }
    if (!box.children.length) box.appendChild(el('section', 'card vazio-card', 'Ligue algum acompanhamento em Perfil › Acompanhamentos.'));
    desenhar7Dias(at);
  }
  function desenhar7Dias(at) {
    const cols = [['Dia']];
    const temAgua = at.indexOf('hidratacao') >= 0, temTreino = at.indexOf('treino') >= 0, temDieta = at.indexOf('dieta') >= 0;
    if (temAgua) cols.push(['Água']); if (temTreino) cols.push(['Treino']);
    if (temDieta) { cols.push(['Prot.']); cols.push(['Fibra']); cols.push(['Saldo']); }
    const temSono = at.indexOf('sono') >= 0, temAlcool = at.indexOf('alcool') >= 0;
    if (temSono) cols.push(['Sono']); if (temAlcool) cols.push(['Álcool']);
    $('painel-semana-box').classList.toggle('escondido', cols.length < 2);
    const cab = $('p7-cab'); cab.innerHTML = ''; const tr0 = el('tr');
    cols.forEach((c, k) => tr0.appendChild(el('th', k ? 'num' : '', c[0]))); cab.appendChild(tr0);
    const tb = $('p7-corpo'); tb.innerHTML = '';
    for (let i = 0; i < 7; i++) {
      const d = somaDias(hoje(), -i); const m = metasDia(d);
      const tr = el('tr', i === 0 ? 'hoje' : '');
      tr.appendChild(el('td', '', i === 0 ? 'hoje' : semanaDe(d) + ' ' + diaCurto(d)));
      const cel = (txt, sit) => tr.appendChild(el('td', 'num' + (sit ? ' t-' + { excelente: 'exc', bom: 'bom', ruim: 'ruim', neutro: 'neutro' }[sit] : ''), txt));
      if (temAgua) { const ma = metasDoDia(d); const t = totalDoDia(d); cel(t ? litros(t) : '—', t ? situacao(t, ma) : null); }
      if (temTreino) { const mn = estado.treinos.filter((t) => t.dia === d).reduce((a, t) => a + (Number(t.minutos) || 0), 0); cel(mn ? mn + ' min' : '—', mn ? 'excelente' : null); }
      if (temDieta) {
        const t = totaisDieta(d);
        if (!t.n) { cel('—'); cel('—'); cel('—'); }
        else {
          cel(num(t.proteina_g) + ' g', m.proteina ? sitPct(t.proteina_g, m.proteina) : null);
          cel(num(t.fibra_g) + ' g', sitPct(t.fibra_g, m.fibra));
          if (m.gasto) { const sd = Math.round(t.kcal - m.gasto); cel((sd > 0 ? '+' : sd < 0 ? '−' : '') + num(Math.abs(sd)), sitSaldo(sd, m.perfil).cls); } else cel('—');
        }
      }
      if (temSono) { const x = sonoDoDia(d); cel(x && x.horas ? horasTxt(x.horas) : '—', x && x.horas ? sitSono(x.horas, metaSono(d)) : null); }
      if (temAlcool) { const ds = dosesDia(d); cel(ds ? numBR(ds, 1) : '—', null); }
      tb.appendChild(tr);
    }
  }

  // ---------- Perfil: metas ----------
  function preencherMetas() {
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('#form-metas')) return;
    const m = metasDia(hoje());
    $('m-proteina').value = pref('meta_proteina_gkg', ''); $('m-proteina').placeholder = '1,6';
    $('m-fibra').value = pref('meta_fibra_g', ''); $('m-fibra').placeholder = String(fibraPadrao(m.perfil));
    $('m-treino').value = pref('meta_treino_min', ''); $('m-treino').placeholder = '150';
    $('m-dica').textContent = 'Em branco = valor padrão. Hoje: proteína ' + (m.proteina ? num(m.proteina) + ' g/dia (' + num(m.gkg, 1) + ' g × ' + num(m.perfil.peso_kg, 1) + ' kg)' : '— (falta o peso)') +
      ' · fibra ' + num(m.fibra) + ' g/dia · treino ' + num(m.treinoMin) + ' min/semana.' +
      (m.tmb ? ' Seu metabolismo basal estimado: ' + kcalTxt(m.tmb) + ' (Mifflin-St Jeor).' : ' Preencha sexo, idade e altura para o app estimar seu gasto de calorias.');
    $('m-salvar').classList.add('escondido');
  }
  ['input', 'change'].forEach((ev) => $('form-metas').addEventListener(ev, () => $('m-salvar').classList.remove('escondido')));
  $('form-metas').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = (id) => String($(id).value).replace(',', '.').trim();
    const p = v('m-proteina'), f = v('m-fibra'), t = v('m-treino');
    if (p && !(Number(p) >= 0.5 && Number(p) <= 4)) { avisar('Proteína: entre 0,5 e 4 g por kg'); return; }
    if (f && !(Number(f) >= 5 && Number(f) <= 80)) { avisar('Fibra: entre 5 e 80 g por dia'); return; }
    if (t && !(Number(t) >= 0 && Number(t) <= 2000)) { avisar('Treino: minutos por semana (ex.: 150)'); return; }
    [['meta_proteina_gkg', p], ['meta_fibra_g', f], ['meta_treino_min', t]].forEach(([k, val]) => { if (val !== pref(k, '')) definirPref(k, val); });
    document.activeElement && document.activeElement.blur && document.activeElement.blur();
    salvou('Metas salvas');
  });

  // ---------- Painel ----------
  const SVGNS = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs) => { const e = document.createElementNS(SVGNS, tag); Object.keys(attrs || {}).forEach((k) => e.setAttribute(k, attrs[k])); return e; };

  function desenharRosca() {
    const dia = hoje();
    const m = metasDoDia(dia);
    const total = totalDoDia(dia);
    const sit = situacao(total, m);
    const pct = m.recomendada ? Math.round((total / m.recomendada) * 100) : 0;
    const C = 2 * Math.PI * 56;
    const arco = $('p-arco');
    arco.style.strokeDashoffset = C * (1 - Math.min(pct, 100) / 100);
    arco.setAttribute('class', 'arco ' + sit);
    // marquinha da meta mínima no anel
    const ang = (Math.min(m.minima / m.recomendada, 1) * 360);
    $('p-marca').setAttribute('transform', 'rotate(' + ang + ' 66 66)');
    $('p-pct').textContent = pct + '%';
    $('p-total').textContent = fmt(total);
    $('p-de').textContent = 'de ' + fmt(m.recomendada) + ' (recomendada)';
    const s = $('p-situacao'); s.innerHTML = ''; s.appendChild(chip(sit));
    $('p-min').textContent = fmt(m.minima);
    $('p-rec').textContent = fmt(m.recomendada);
    const falta = (sit === 'ruim' ? m.minima : m.recomendada) - total;
    $('p-falta').textContent = sit === 'excelente' ? 'Meta recomendada batida! 🎉'
      : 'Faltam ' + fmt(falta) + ' para a ' + (sit === 'ruim' ? 'mínima' : 'recomendada');
  }

  function desenharMes() {
    const dia = hoje();
    const ini = dia.slice(0, 8) + '01';
    const comeco = primeiroDia() > ini ? primeiroDia() : ini;
    let tot = 0, somaMin = 0, somaRec = 0, n = 0, dMin = 0, dRec = 0;
    for (let d = comeco; d <= dia; d = somaDias(d, 1)) {
      const md = metasDoDia(d); const t = totalDoDia(d);
      tot += t; somaMin += md.minima; somaRec += md.recomendada; n++;
      if (t >= md.minima) dMin++;
      if (t >= md.recomendada) dRec++;
    }
    const nomeMes = new Date(dia + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long' });
    $('m-titulo').textContent = 'Avaliação de ' + nomeMes;
    $('m-periodo').textContent = n + (n === 1 ? ' dia' : ' dias') + ' contados (de ' + diaCurto(comeco) + ' até hoje)';
    const s = $('m-situacao'); s.innerHTML = ''; s.appendChild(chip(situacao(tot, { minima: somaMin, recomendada: somaRec })));
    $('m-total').textContent = litros(tot);
    $('m-meta-min').textContent = litros(somaMin);
    $('m-meta-rec').textContent = litros(somaRec);
    $('m-dias-min').textContent = dMin + ' de ' + n;
    $('m-dias-rec').textContent = dRec + ' de ' + n;
    $('m-barra-min').style.width = (n ? (dMin / n) * 100 : 0) + '%';
    $('m-barra-rec').style.width = (n ? (dRec / n) * 100 : 0) + '%';
  }

  function desenharSemana() {
    const box = $('grafico-semana');
    const W = Math.max(280, box.clientWidth || 320), H = 220;
    const pad = { e: 36, d: 12, t: 14, b: 28 };
    const dias = [];
    for (let i = 6; i >= 0; i--) {
      const d = somaDias(hoje(), -i); const m = metasDoDia(d);
      dias.push({ dia: d, total: totalDoDia(d), minima: m.minima, recomendada: m.recomendada });
    }
    const maior = Math.max(...dias.map((d) => Math.max(d.total, d.recomendada)));
    const topo = Math.max(1000, Math.ceil((maior * 1.08) / 500) * 500);
    const x = (i) => pad.e + (i * (W - pad.e - pad.d)) / 6;
    const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / topo);
    const g = svg('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img',
      'aria-label': 'Consumo de água dos últimos 7 dias comparado com as metas mínima e recomendada' });

    // grade e eixo (em litros)
    const passo = topo <= 2000 ? 500 : topo <= 4000 ? 1000 : 1500;
    for (let v = 0; v <= topo; v += passo) {
      g.appendChild(svg('line', { x1: pad.e, x2: W - pad.d, y1: y(v), y2: y(v), class: v ? 'grade' : 'base' }));
      const t = svg('text', { x: pad.e - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'eixo' });
      t.textContent = (v / 1000).toLocaleString('pt-BR') + ' L'; g.appendChild(t);
    }
    dias.forEach((d, i) => {
      const t = svg('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', class: 'eixo' + (i === 6 ? ' forte' : '') });
      t.textContent = i === 6 ? 'hoje' : semanaDe(d.dia); g.appendChild(t);
    });

    // área do consumo
    const pts = dias.map((d, i) => x(i) + ',' + y(d.total)).join(' ');
    g.appendChild(svg('polygon', { points: x(0) + ',' + y(0) + ' ' + pts + ' ' + x(6) + ',' + y(0), class: 'area' }));
    g.appendChild(svg('polyline', { points: pts, class: 'linha-consumo' }));
    // linhas das metas
    g.appendChild(svg('polyline', { points: dias.map((d, i) => x(i) + ',' + y(d.minima)).join(' '), class: 'linha-min' }));
    g.appendChild(svg('polyline', { points: dias.map((d, i) => x(i) + ',' + y(d.recomendada)).join(' '), class: 'linha-rec' }));
    dias.forEach((d, i) => g.appendChild(svg('circle', { cx: x(i), cy: y(d.total), r: 4, class: 'ponto' })));

    // camada de passar o dedo / mouse
    const guia = svg('line', { y1: pad.t, y2: H - pad.b, class: 'guia', visibility: 'hidden' });
    g.appendChild(guia);
    const dica = $('dica-semana');
    const alvo = svg('rect', { x: pad.e - 10, y: 0, width: W - pad.e - pad.d + 20, height: H, fill: 'transparent' });
    function mover(ev) {
      const r = g.getBoundingClientRect();
      const px = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      const i = Math.max(0, Math.min(6, Math.round(((px - pad.e) / (W - pad.e - pad.d)) * 6)));
      const d = dias[i];
      guia.setAttribute('x1', x(i)); guia.setAttribute('x2', x(i)); guia.setAttribute('visibility', 'visible');
      dica.innerHTML = '';
      dica.appendChild(el('div', 'dica-dia', (i === 6 ? 'Hoje' : semanaDe(d.dia)) + ', ' + diaCurto(d.dia)));
      [['consumo', 'Consumo', d.total], ['rec', 'Recomendada', d.recomendada], ['min', 'Mínima', d.minima]].forEach(([c, n, v]) => {
        const l = el('div', 'dica-linha'); l.appendChild(el('span', 'amostra ' + c)); l.appendChild(el('span', '', n));
        l.appendChild(el('b', '', fmt(v))); dica.appendChild(l);
      });
      dica.appendChild(chip(situacao(d.total, d)));
      dica.classList.add('ver');
      const largura = dica.offsetWidth;
      dica.style.left = Math.max(0, Math.min(W - largura, x(i) + (i > 3 ? -largura - 12 : 12))) + 'px';
    }
    const esconder = () => { guia.setAttribute('visibility', 'hidden'); dica.classList.remove('ver'); };
    alvo.addEventListener('mousemove', mover);
    alvo.addEventListener('touchstart', mover, { passive: true });
    alvo.addEventListener('touchmove', mover, { passive: true });
    alvo.addEventListener('mouseleave', esconder);
    g.appendChild(alvo);

    box.querySelectorAll('svg').forEach((s) => s.remove());
    box.insertBefore(g, dica);
  }

  function desenharPainel() {
    desenharMetasPainel();
    $('aviso-perfil').classList.toggle('escondido', !!perfilNoDia(hoje()));
    desenharRosca(); desenharMes(); desenharSemana();
  }
  let redimTimer;
  window.addEventListener('resize', () => { clearTimeout(redimTimer); redimTimer = setTimeout(() => { if (secao === 'painel') desenharSemana(); }, 150); });

  // ---------- Backup ----------
  // Google: os dados já estão no Drive; o botão baixa uma cópia .csv (separada por ";" para abrir no Excel em português).
  // Sem conta: backup completo em .json, que pode ser restaurado aqui ou em outro aparelho.
  // Nos dois casos o arquivo vai para a tela de compartilhar do celular (salvar em Arquivos, mandar por e-mail, WhatsApp…).
  function montarCsv() {
    const cel = (v) => { const t = v === undefined || v === null ? '' : String(v); return /[;"\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
    const linhas = ['Ginga - backup de ' + new Date().toLocaleString('pt-BR')];
    Object.keys(TABELAS).forEach((t) => {
      linhas.push('', '[' + t + ']', TABELAS[t].map(cel).join(';'));
      listaDe(t).forEach((i) => linhas.push(TABELAS[t].map((c) => cel(typeof i[c] === 'number' ? String(i[c]).replace('.', ',') : i[c])).join(';')));
    });
    return '﻿' + linhas.join('\r\n');
  }
  function montarJson() {
    const dados = {};
    Object.keys(TABELAS).forEach((t) => { dados[t] = listaDe(t); });
    const u = usuarioLocal();
    return JSON.stringify({ app: 'Ginga', formato: 1, criado_em: new Date().toISOString(), nome: u ? u.nome : '', dados });
  }
  // lê um backup .json e devolve o estado (ou null se o arquivo não for do app; aceita backups antigos do ShapeUp)
  function lerBackup(txt) {
    let o; try { o = JSON.parse(txt); } catch (e) { return null; }
    if (!o || (o.app !== 'Ginga' && o.app !== 'ShapeUp') || !o.dados || typeof o.dados !== 'object') return null;
    const e = estadoVazio();
    Object.keys(TABELAS).forEach((t) => {
      const l = o.dados[t];
      if (Array.isArray(l)) e[CHAVES[t]] = l.filter((x) => x && typeof x === 'object' && x.id).map((x) => {
        const r = {}; TABELAS[t].forEach((c) => { r[c] = x[c] === undefined || x[c] === null ? '' : x[c]; }); return r;
      });
    });
    return { nome: String(o.nome || '').slice(0, 40), estado: e };
  }

  async function compartilharArquivo(conteudo, nome, tipo) {
    const arq = new File([conteudo], nome, { type: tipo });
    if (navigator.canShare && navigator.canShare({ files: [arq] })) {
      try { await navigator.share({ files: [arq], title: 'Backup Ginga' }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = el('a'); a.href = URL.createObjectURL(arq); a.download = arq.name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    return true;
  }

  async function fazerBackup() {
    if (ehGoogle()) {
      if (await compartilharArquivo(montarCsv(), 'ginga-dados-' + hoje() + '.csv', 'text/csv')) avisar('Cópia dos dados pronta');
      return;
    }
    const ok = await compartilharArquivo(montarJson(), 'ginga-backup-' + hoje() + '.json', 'application/json');
    if (ok) { guardar.gravar('shape-backup-' + sessao.id, Date.now()); avisar('Backup pronto'); desenhar(); atualizarStatus(); }
  }
  $('btn-backup').onclick = fazerBackup;

  // restaurar: no Perfil (troca os dados do usuário atual) ou na tela de entrar (cria um usuário com os dados)
  let destinoImportar = null;
  function escolherArquivo(destino) { destinoImportar = destino; $('arq-importar').value = ''; $('arq-importar').click(); }
  $('arq-importar').addEventListener('change', async () => {
    const f = $('arq-importar').files[0]; if (!f) return;
    const b = lerBackup(await f.text());
    if (!b) { avisar('Esse arquivo não é um backup do Ginga'); return; }
    if (destinoImportar === 'login') { prepararImportacaoNoLogin(b); return; }
    const n = Object.keys(CHAVES).reduce((t, k) => t + b.estado[CHAVES[k]].length, 0);
    if (!confirm('Restaurar este backup (' + n + ' registros)? Os dados atuais deste usuário serão substituídos.')) return;
    estado = b.estado; salvarEstado();
    aplicarModulos(); desenhar(); atualizarStatus(); avisar('Backup restaurado');
  });
  $('btn-restaurar').onclick = () => escolherArquivo('perfil');
  $('btn-apagar-local').onclick = () => {
    const u = usuarioLocal(); if (!u) return;
    if (!confirm('Apagar TODOS os dados de ' + u.nome + ' deste aparelho? Isso não pode ser desfeito.')) return;
    if (!confirm('Tem certeza? Se não tiver backup, os dados serão perdidos.')) return;
    guardar.apagar(chaveDados()); guardar.apagar('shape-backup-' + u.id);
    locais = locais.filter((x) => x.id !== u.id); guardar.gravar(CHAVE_LOCAIS, locais);
    sair(); avisar('Dados apagados deste aparelho');
  };

  // ---------- Relatório da semana (e-mail ou WhatsApp, a pessoa só toca em enviar) ----------
  function montarRelatorio() {
    const fim = hoje(); const ini = somaDias(fim, -6);
    const u = usuarioLocal();
    const nome = u ? u.nome : (conta && conta.nome) || '';
    const L = ['Ginga · resumo de ' + diaCurto(ini) + ' a ' + diaCurto(fim) + (nome ? ' · ' + nome : ''), ''];
    const p = perfilAtual();
    if (p && p.peso_kg) L.push('Peso: ' + num(p.peso_kg, 1) + ' kg', '');
    if (moduloAtivo('treino')) {
      const ts = estado.treinos.filter((t) => t.dia >= ini && t.dia <= fim).sort((a, b) => ((a.dia + (a.hora || '')) < (b.dia + (b.hora || '')) ? -1 : 1));
      const soma = (c) => ts.reduce((s, t) => s + (Number(t[c]) || 0), 0);
      L.push('TREINOS: ' + ts.length + (ts.length === 1 ? ' treino' : ' treinos') + ', ' + num(soma('minutos')) + ' min' +
        (soma('kcal_ativas') ? ', ' + num(soma('kcal_ativas')) + ' kcal ativas' : '') + (soma('distancia_km') ? ', ' + num(soma('distancia_km'), 1) + ' km' : ''));
      ts.forEach((t) => L.push('• ' + semanaDe(t.dia) + ' ' + diaCurto(t.dia) + ' · ' + nomeAtividade(t) + ' ' + t.minutos + ' min'));
      L.push('');
    }
    if (moduloAtivo('hidratacao')) {
      let tot = 0, dMin = 0, dRec = 0, n = 0;
      const comeco = primeiroDia() > ini ? primeiroDia() : ini;
      for (let d = comeco; d <= fim; d = somaDias(d, 1)) {
        const m = metasDoDia(d); const t = totalDoDia(d); tot += t; n++;
        if (t >= m.minima) dMin++; if (t >= m.recomendada) dRec++;
      }
      L.push('ÁGUA: média de ' + fmt(n ? tot / n : 0) + ' por dia', '• ' + dMin + ' de ' + n + ' dias na meta mínima', '• ' + dRec + ' de ' + n + ' dias na recomendada', '');
    }
    if (moduloAtivo('sono')) {
      const ns = estado.sono.filter((x) => x.dia >= ini && x.dia <= fim && x.horas > 0);
      const nn = estado.sono.filter((x) => x.dia >= ini && x.dia <= fim && x.nota > 0);
      if (ns.length || nn.length) L.push('SONO: ' + (ns.length ? 'média de ' + horasTxt(ns.reduce((a, x) => a + x.horas, 0) / ns.length) + ' por noite (' + ns.length + ' noites)' : '') +
        (nn.length ? (ns.length ? ', ' : '') + 'nota média ' + numBR(nn.reduce((a, x) => a + x.nota, 0) / nn.length, 1) + ' de 5' : ''), '');
    }
    if (moduloAtivo('alcool')) {
      const al = estado.alcool.filter((x) => x.dia >= ini && x.dia <= fim);
      const ds = al.reduce((a, x) => a + (Number(x.doses) || 0), 0);
      L.push('ÁLCOOL: ' + numBR(ds, 1) + ' doses de 10 g em 7 dias (meta: até ' + numBR(metaAlcool(), 1) + ' por semana)', '');
    }
    L.push('Enviado pelo app Ginga');
    return L.join('\n');
  }
  $('rel-email').onclick = () => {
    const para = pref('relatorio_email', '');
    location.href = 'mailto:' + encodeURIComponent(para).replace('%40', '@') + '?subject=' + encodeURIComponent('Ginga - resumo da semana') +
      '&body=' + encodeURIComponent(montarRelatorio());
  };
  $('rel-whats').onclick = () => {
    let n = pref('relatorio_whatsapp', '').replace(/\D/g, '');
    if (n && n.length <= 11) n = '55' + n; // número brasileiro sem o código do país
    window.open('https://wa.me/' + n + '?text=' + encodeURIComponent(montarRelatorio()), '_blank');
  };

  // ---------- Modo sem conta: aviso de onde ficam os dados e dica de instalar ----------
  // lembrete de backup no topo do Início (só no modo sem conta), a cada 7 dias
  function desenharAlertaBackup() {
    const box = $('alerta-backup');
    let atrasado = false, ult = 0;
    if (ehLocal() && secao === 'home') {
      ult = Number(guardar.ler('shape-backup-' + sessao.id, 0));
      const u = usuarioLocal();
      const desde = ult || (u && u.criado_em ? Date.parse(u.criado_em) : Date.now());
      atrasado = Date.now() - desde > 7 * 86400000;
    }
    box.classList.toggle('escondido', !atrasado);
    if (!atrasado) return;
    box.innerHTML = '';
    box.appendChild(el('span', '', ult ? 'Seu último backup tem mais de 7 dias.' : 'Você ainda não fez backup dos seus dados.'));
    const b = el('button', 'link', 'Fazer backup'); b.type = 'button'; b.onclick = fazerBackup; box.appendChild(b);
  }
  const instalado = () => !!(navigator.standalone || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches));
  function dicaInstalar(box, mostrarSe) {
    if (!mostrarSe || instalado()) { box.classList.add('escondido'); return; }
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    box.innerHTML = '<b>Instale o app na tela de início.</b> Assim ele abre como um app e o aparelho guarda seus dados com mais segurança. ' +
      (ios ? 'No Safari, toque em <b>Compartilhar</b> e depois em <b>Adicionar à Tela de Início</b>.'
        : 'No Chrome, abra o menu <b>⋮</b> e toque em <b>Instalar app</b> (ou <b>Adicionar à tela inicial</b>).');
    box.classList.remove('escondido');
  }

  // ---------- Desenho geral ----------
  function desenhar() {
    if ($('tela-app').classList.contains('escondido')) return;
    desenharAlertaBackup();
    if (secao === 'painel') desenharPainel();
    else if (secao === 'home') desenharHome();
    else if (secao === 'hidratacao') desenharHidratacao();
    else if (secao === 'treino') desenharTreinos();
    else if (secao === 'dieta') desenharDieta();
    else if (secao === 'suplementacao') desenharSuplementacao();
    else if (secao === 'sono') desenharSono();
    else if (secao === 'alcool') desenharAlcool();
    else if (secao === 'perfil') desenharPerfil();
    else if (CADASTROS[secao]) desenharCadastro();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden || $('tela-app').classList.contains('escondido')) return;
    desenhar(); sincronizar();
  });
  window.addEventListener('online', sincronizar);
  window.addEventListener('offline', atualizarStatus);

  // ---------- Entrar sem conta (nome + PIN, dados só neste aparelho) ----------
  // O PIN só tranca a entrada neste aparelho (não criptografa os dados). Guardamos um resumo (hash) dele, nunca o PIN.
  async function resumoPin(sal, pin) {
    const txt = 'shapeup:' + sal + ':' + pin;
    if (window.crypto && crypto.subtle) {
      const b = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt)));
      return Array.from(b).map((x) => x.toString(16).padStart(2, '0')).join('');
    }
    let h = 5381; for (let i = 0; i < txt.length; i++) h = ((h * 33) ^ txt.charCodeAt(i)) >>> 0;
    return 'x' + h.toString(16);
  }
  let llModo = 'criar';       // 'criar' | 'entrar'
  let llEscolhido = null;     // usuário escolhido para entrar
  let importando = null;      // backup carregado na tela de entrar, esperando nome + PIN
  const msgLocal = (t, erro) => { $('msg-local').className = 'msg' + (erro ? ' erro' : ''); $('msg-local').textContent = t || ''; };

  function abrirLoginLocal(modo) {
    $('login-escolha').classList.add('escondido'); $('login-local').classList.remove('escondido');
    llModo = modo || (locais.length ? 'entrar' : 'criar');
    if (llModo === 'entrar' && !llEscolhido && locais.length === 1) llEscolhido = locais[0];
    desenharLoginLocal();
  }
  function desenharLoginLocal() {
    const criar = llModo === 'criar';
    $('ll-titulo').textContent = importando ? 'Restaurar backup' : criar ? 'Criar usuário neste aparelho' : 'Quem está usando?';
    const box = $('ll-contas'); box.innerHTML = '';
    box.classList.toggle('escondido', criar);
    if (!criar) locais.forEach((u) => {
      const b = el('button', '', u.nome); b.type = 'button'; b.setAttribute('aria-pressed', String(!!llEscolhido && llEscolhido.id === u.id));
      b.onclick = () => { llEscolhido = u; desenharLoginLocal(); $('ll-pin').focus(); };
      box.appendChild(b);
    });
    $('ll-rot-nome').classList.toggle('escondido', !criar);
    $('ll-rot-pin2').classList.toggle('escondido', !criar);
    $('ll-pin').closest('label').classList.toggle('escondido', !criar && !llEscolhido);
    $('ll-entrar').classList.toggle('escondido', !criar && !llEscolhido);
    $('ll-entrar').textContent = criar ? (importando ? 'Restaurar e entrar' : 'Criar e entrar') : 'Entrar';
    $('ll-alternar').classList.toggle('escondido', !!importando || (criar && !locais.length));
    $('ll-alternar').textContent = criar ? 'Já tenho usuário neste aparelho' : 'Criar outro usuário';
    $('ll-importar').classList.toggle('escondido', !!importando);
    $('ll-pin').value = ''; $('ll-pin2').value = '';
    dicaInstalar($('ll-instalar'), true);
  }
  function prepararImportacaoNoLogin(b) {
    importando = b; llModo = 'criar'; desenharLoginLocal();
    $('ll-nome').value = b.nome;
    msgLocal('Backup carregado' + (b.nome ? ' (' + b.nome + ')' : '') + '. Confirme o nome e crie um PIN para entrar.');
  }
  $('btn-local').onclick = () => { msgLocal(''); abrirLoginLocal(); };
  $('ll-alternar').onclick = () => { msgLocal(''); llEscolhido = null; abrirLoginLocal(llModo === 'criar' ? 'entrar' : 'criar'); };
  $('ll-importar').onclick = () => escolherArquivo('login');
  $('ll-voltar').onclick = () => {
    importando = null; llEscolhido = null; msgLocal('');
    $('login-local').classList.add('escondido'); $('login-escolha').classList.remove('escondido');
  };
  $('form-local').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = $('ll-pin').value.trim();
    if (!/^\d{4,6}$/.test(pin)) { msgLocal('O PIN deve ter de 4 a 6 números.', true); $('ll-pin').focus(); return; }
    if (llModo === 'entrar') {
      if (!llEscolhido) return;
      if (await resumoPin(llEscolhido.sal, pin) !== llEscolhido.pin) { msgLocal('PIN incorreto.', true); $('ll-pin').value = ''; $('ll-pin').focus(); return; }
      entrarLocal(llEscolhido); return;
    }
    const nome = $('ll-nome').value.trim().replace(/\s+/g, ' ');
    if (nome.length < 2) { msgLocal('Digite seu nome.', true); $('ll-nome').focus(); return; }
    if (locais.some((u) => u.nome.toLowerCase() === nome.toLowerCase())) { msgLocal('Já existe um usuário com esse nome neste aparelho.', true); return; }
    if (pin !== $('ll-pin2').value.trim()) { msgLocal('Os dois PINs não são iguais.', true); $('ll-pin2').focus(); return; }
    const u = { id: novoId(), nome, sal: novoId(), criado_em: new Date().toISOString() };
    u.pin = await resumoPin(u.sal, pin);
    locais.push(u); guardar.gravar(CHAVE_LOCAIS, locais);
    if (importando) guardar.gravar('shape-local-' + u.id, importando.estado);
    importando = null;
    entrarLocal(u);
  });
  function entrarLocal(u) {
    definirSessao({ modo: 'local', id: u.id });
    llEscolhido = null; msgLocal(''); $('ll-nome').value = '';
    // pede ao navegador para não apagar os dados do app quando faltar espaço
    try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* */ }
    abrirApp();
  }

  // ---------- Mudar a forma de acesso (sem conta ↔ Google), a qualquer momento ----------
  // Sem conta → Google: confirma o PIN deste aparelho, entra no Google e o app junta os dados do aparelho aos do Drive.
  //   Depois que tudo subiu para o Drive, o usuário sem conta é apagado do aparelho (os dados passam a morar no Drive).
  // Google → sem conta: o acesso ao Google tem de estar válido e sincronizado (se não, entra no Google de novo para confirmar);
  //   a pessoa cria nome + PIN, os dados são copiados para o aparelho e o app sai do Google. A planilha continua no Drive.
  const CHAVE_MIGRAR = 'shape-migrar'; // { de: 'local', id, fase: 'copiar'|'enviar' } | { de: 'google', fase: 'confirmar' }
  const migracao = () => guardar.ler(CHAVE_MIGRAR, null);

  function continuarMigracao() {
    const m = migracao();
    if (!m || m.de !== 'local' || m.fase !== 'copiar' || !ehGoogle()) return;
    const dados = guardar.ler('shape-local-' + m.id, null);
    if (dados) {
      // junta por id: o que só existe no aparelho sobe; o que existe nos dois fica com a versão mais recente
      emLoteDe(() => Object.keys(TABELAS).forEach((t) => {
        const lista = dados[CHAVES[t]] || [];
        const atuais = {}; listaDe(t).forEach((x) => { atuais[x.id] = x; });
        const trocar = [];
        lista.forEach((x) => {
          if (!x || !x.id) return;
          const y = atuais[x.id];
          if (!y) registrar(t, x);
          else if (String(x.registrado_em || '') > String(y.registrado_em || '')) trocar.push(x);
        });
        if (trocar.length) substituirVarios(t, trocar);
      }));
    }
    guardar.gravar(CHAVE_MIGRAR, Object.assign({}, m, { fase: 'enviar' }));
  }
  // chamado depois de cada sincronização: quando a fila esvazia, os dados do aparelho já estão no Drive
  function concluirMigracao() {
    const m = migracao();
    if (!m || m.de !== 'local' || m.fase !== 'enviar' || !ehGoogle() || ultimoErro || estado.fila.length) return;
    guardar.apagar('shape-local-' + m.id); guardar.apagar('shape-backup-' + m.id);
    locais = locais.filter((x) => x.id !== m.id); guardar.gravar(CHAVE_LOCAIS, locais);
    guardar.apagar(CHAVE_MIGRAR);
    avisar('Pronto! Seus dados agora ficam no seu Google Drive.');
  }

  function abrirTrocaAcesso() {
    abrirFolha('Forma de acesso', (c) => {
      const u = usuarioLocal();
      const atual = el('div', 'acesso-atual');
      atual.appendChild(el('small', 'muted', 'Hoje você usa'));
      atual.appendChild(el('b', '', ehGoogle() ? 'Conta Google' + (conta && conta.email ? ' · ' + conta.email : '') : 'Sem conta, neste aparelho' + (u ? ' · ' + u.nome : '')));
      atual.appendChild(el('small', 'muted', ehGoogle() ? 'Dados na planilha do seu Google Drive, em qualquer aparelho.' : 'Dados só neste aparelho, protegidos pelo seu PIN.'));
      c.appendChild(atual);
      if (ehLocal()) montarLocalParaGoogle(c, u); else montarGoogleParaLocal(c);
      if (emBoasVindas) {
        // ainda no primeiro acesso: dá para desistir e voltar à tela de entrar
        const v = el('button', 'link centro-bloco espaco-cima', ehLocal() ? 'Desistir deste usuário e voltar à tela de entrar' : 'Sair e voltar à tela de entrar'); v.type = 'button';
        v.onclick = () => {
          if (ehLocal()) {
            if (!confirm('Apagar o usuário ' + (u ? u.nome : '') + ' que você acabou de criar e voltar à tela de entrar?')) return;
            guardar.apagar(chaveDados()); locais = locais.filter((x) => !u || x.id !== u.id); guardar.gravar(CHAVE_LOCAIS, locais);
          }
          fecharFolha(); sairDasBoasVindas(); sair();
        };
        c.appendChild(v);
      }
    });
  }
  function sairDasBoasVindas() {
    if (!emBoasVindas) return;
    emBoasVindas = false; $('perfil-dados-card').appendChild($('form-perfil'));
  }

  function montarLocalParaGoogle(c, u) {
    c.appendChild(el('div', 'sub-rotulo', 'Passar para a conta Google'));
    if (!temGoogle) { c.appendChild(el('p', 'muted pequeno', 'Esta instalação do app não tem a entrada com Google configurada.')); return; }
    c.appendChild(el('p', 'muted pequeno', 'Seus dados vão para uma planilha no seu Google Drive e você passa a entrar de qualquer aparelho. ' +
      'O que você já registrou aqui é levado junto; depois que tudo chegar ao Drive, o usuário sem conta sai deste aparelho.'));
    const f = el('form', 'formulario');
    const l = el('label', '', 'Para confirmar, digite seu PIN'); const i = el('input'); i.type = 'password'; i.inputMode = 'numeric'; i.maxLength = 6; i.autocomplete = 'off'; i.placeholder = '••••';
    l.appendChild(i); f.appendChild(l);
    const msg = el('p', 'msg erro'); f.appendChild(msg);
    const b = el('button', 'google'); b.type = 'submit';
    b.innerHTML = '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.6 17.6 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 7l7.5 5.8c4.4-4 6.8-10 6.8-17.3z"/><path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.2.8-4.7l-7.8-6C1 16.6 0 20.2 0 24s1 7.4 2.6 10.7l7.8-6z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.4 0-11.7-4.1-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z"/></svg> Confirmar e entrar com Google';
    f.appendChild(b);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!u) return;
      if (!navigator.onLine) { msg.textContent = 'Precisa de internet para entrar no Google.'; return; }
      if (await resumoPin(u.sal, i.value.trim()) !== u.pin) { msg.textContent = 'PIN incorreto.'; i.value = ''; i.focus(); return; }
      salvarEstado();
      guardar.gravar(CHAVE_MIGRAR, { de: 'local', id: u.id, fase: 'copiar', em: Date.now() });
      // começa limpo do lado do Google neste aparelho
      token = null; conta = null; [CHAVE_TOKEN, CHAVE_CONTA, 'shape-dados-v3', 'shape-planilha', 'shape-renovou', 'shape-sinc'].forEach(guardar.apagar);
      msg.className = 'msg'; msg.textContent = 'Abrindo o Google…';
      irParaGoogle(false);
    };
    c.appendChild(f);
    setTimeout(() => i.focus(), 80);
  }

  function montarGoogleParaLocal(c) {
    c.appendChild(el('div', 'sub-rotulo', 'Passar a usar sem conta, só neste aparelho'));
    c.appendChild(el('p', 'muted pequeno', 'Seus dados são copiados para este aparelho e o app sai da sua conta Google. ' +
      'A planilha continua no seu Drive (você pode apagá-la lá, se quiser). Sem conta, os dados ficam só neste aparelho: faça backups.'));
    const box = el('div'); c.appendChild(box);
    const pronto = () => ehGoogle() && tokenValido() && navigator.onLine && !estado.fila.length && !ultimoErro && !sincronizando;
    function desenharPasso() {
      box.innerHTML = '';
      if (!navigator.onLine) { box.appendChild(el('p', 'msg erro', 'Conecte-se à internet: antes de trocar, o app confere que tudo está no Drive.')); return; }
      if (!tokenValido()) {
        box.appendChild(el('p', 'muted pequeno', 'Para sua segurança, confirme que é você entrando no Google de novo.'));
        const b = el('button', 'google', 'Confirmar no Google'); b.type = 'button';
        b.onclick = () => { guardar.gravar(CHAVE_MIGRAR, { de: 'google', fase: 'confirmar', em: Date.now() }); guardar.apagar('shape-renovou'); irParaGoogle(false); };
        box.appendChild(b); return;
      }
      if (!pronto()) {
        const aberta = () => !$('folha').classList.contains('escondido') && box.isConnected;
        if (ultimoErro && !sincronizando) {
          box.appendChild(el('p', 'msg erro', ultimoErro));
          const b = el('button', 'cinza largo', 'Tentar de novo'); b.type = 'button';
          b.onclick = () => { ultimoErro = ''; box.innerHTML = ''; box.appendChild(el('p', 'muted pequeno', 'Conferindo se está tudo salvo no Drive…')); sincronizar().then(() => { if (aberta()) desenharPasso(); }); };
          box.appendChild(b); return;
        }
        box.appendChild(el('p', 'muted pequeno', 'Conferindo se está tudo salvo no Drive…'));
        if (sincronizando) setTimeout(() => { if (aberta()) desenharPasso(); }, 700);
        else sincronizar().then(() => { if (aberta()) desenharPasso(); });
        return;
      }
      const f = el('form', 'formulario');
      const ln = el('label', '', 'Seu nome'); const n = el('input'); n.maxLength = 40; n.value = ((conta && conta.nome) || '').split(' ')[0]; n.autocomplete = 'off'; ln.appendChild(n); f.appendChild(ln);
      const lp = el('label', '', 'Crie um PIN (4 a 6 números)'); const p1 = el('input'); p1.type = 'password'; p1.inputMode = 'numeric'; p1.maxLength = 6; p1.autocomplete = 'off'; p1.placeholder = '••••'; lp.appendChild(p1); f.appendChild(lp);
      const lp2 = el('label', '', 'Repita o PIN'); const p2 = el('input'); p2.type = 'password'; p2.inputMode = 'numeric'; p2.maxLength = 6; p2.autocomplete = 'off'; p2.placeholder = '••••'; lp2.appendChild(p2); f.appendChild(lp2);
      const msg = el('p', 'msg erro'); f.appendChild(msg);
      const b = el('button', 'primario largo', 'Copiar para este aparelho e sair do Google'); b.type = 'submit'; f.appendChild(b);
      f.onsubmit = async (e) => {
        e.preventDefault();
        const nome = n.value.trim().replace(/\s+/g, ' ');
        if (nome.length < 2) { msg.textContent = 'Digite seu nome.'; n.focus(); return; }
        if (locais.some((x) => x.nome.toLowerCase() === nome.toLowerCase())) { msg.textContent = 'Já existe um usuário com esse nome neste aparelho.'; n.focus(); return; }
        if (!/^\d{4,6}$/.test(p1.value.trim())) { msg.textContent = 'O PIN deve ter de 4 a 6 números.'; p1.focus(); return; }
        if (p1.value.trim() !== p2.value.trim()) { msg.textContent = 'Os dois PINs não são iguais.'; p2.focus(); return; }
        if (!pronto()) { desenharPasso(); return; }
        const u = { id: novoId(), nome, sal: novoId(), criado_em: new Date().toISOString() };
        u.pin = await resumoPin(u.sal, p1.value.trim());
        const copia = estadoVazio();
        Object.values(CHAVES).forEach((k) => { copia[k] = JSON.parse(JSON.stringify(estado[k] || [])); });
        guardar.gravar('shape-local-' + u.id, copia);
        locais.push(u); guardar.gravar(CHAVE_LOCAIS, locais);
        // sai do Google (revoga o acesso e apaga a cópia do Google deste aparelho)
        revogarGoogle();
        token = null; conta = null; planilha = null;
        [CHAVE_TOKEN, CHAVE_CONTA, 'shape-dados-v3', 'shape-planilha', 'shape-renovou', 'shape-sinc', CHAVE_MIGRAR].forEach(guardar.apagar);
        fecharFolha(); sairDasBoasVindas();
        entrarLocal(u);
        avisar('Pronto! Agora seus dados ficam só neste aparelho.');
      };
      box.appendChild(f);
    }
    desenharPasso();
  }
  $('btn-acesso').onclick = abrirTrocaAcesso;
  $('bv-acesso').onclick = abrirTrocaAcesso;

  // ---------- Boas-vindas (só no primeiro acesso) ----------
  let emBoasVindas = false;
  let bvLigados = [];
  function abrirBoasVindas() {
    emBoasVindas = true;
    const p = pref('modulos', null);
    bvLigados = p === null ? MODULOS.map((m) => m.id) : p.split(',').filter(Boolean);
    const u = usuarioLocal();
    const nome = ((u ? u.nome : (conta && conta.nome)) || '').split(' ')[0];
    $('bv-ola').textContent = nome ? 'Boas-vindas, ' + nome + '!' : 'Boas-vindas!';
    desenharModulos($('bv-modulos'), bvLigados, (id, ligado) => {
      bvLigados = MODULOS.map((m) => m.id).filter((x) => (x === id ? ligado : bvLigados.indexOf(x) >= 0));
      $('bv-msg').textContent = '';
    });
    passoBoasVindas(1);
    mostrar('boas-vindas');
  }
  function passoBoasVindas(n) {
    $('bv-1').classList.toggle('escondido', n !== 1); $('bv-2').classList.toggle('escondido', n !== 2);
    $('bv-p1').classList.toggle('ativo', true); $('bv-p2').classList.toggle('ativo', n === 2);
    if (n === 2) { $('bv-perfil').appendChild($('form-perfil')); preencherPerfil(); }
    window.scrollTo(0, 0);
  }
  $('bv-continuar').onclick = () => {
    if (!bvLigados.length) { $('bv-msg').textContent = 'Ligue pelo menos um acompanhamento.'; return; }
    passoBoasVindas(2);
  };
  $('bv-voltar').onclick = () => passoBoasVindas(1);
  function concluirBoasVindas() {
    definirPref('modulos', bvLigados.join(','));
    definirPref('boas_vindas', new Date().toISOString());
    definirPref('modulos_v', VERSAO_MODULOS);
    emBoasVindas = false;
    $('perfil-dados-card').appendChild($('form-perfil')); // devolve o formulário ao Perfil
    secao = 'home';
    entrarNoApp();
    avisar('Tudo pronto!');
  }

  // ---------- Abrir o app ----------
  async function abrirApp() {
    carregarEstado();
    const t = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' });
    $('data-hoje').textContent = t.charAt(0).toUpperCase() + t.slice(1);
    $('tela-app').classList.remove('carregando');
    // Google, primeira vez neste aparelho: traz os dados do Drive antes (a pessoa pode já ter feito as boas-vindas em outro aparelho)
    const m = migracao();
    if (ehGoogle() && ((!pref('boas_vindas', '') && !guardar.ler('shape-sinc', 0)) || (m && m.de === 'local' && m.fase === 'copiar')) && navigator.onLine && tokenValido()) {
      mostrar('login');
      $('login-escolha').classList.remove('escondido'); $('login-local').classList.add('escondido');
      $('msg-login').className = 'msg'; $('msg-login').textContent = 'Carregando seus dados do Drive…';
      await sincronizar();
      $('msg-login').textContent = '';
    }
    if (!pref('boas_vindas', '')) { abrirBoasVindas(); return; }
    entrarNoApp();
    // voltou do Google para confirmar a troca para "sem conta": continua de onde parou
    if (ehGoogle() && m && m.de === 'google') { guardar.apagar(CHAVE_MIGRAR); irPara('perfil'); abrirTrocaAcesso(); }
  }
  function entrarNoApp() {
    if (ehLocal()) { semearCadastros(); ligarModulosNovos(); }
    mostrar('app');
    aplicarModulos();
    irPara(secao); atualizarStatus(); sincronizar();
  }

  // ---------- Início ----------
  (function iniciar() {
    if (!temGoogle) { ['btn-google', 'txt-google', 'ou-google'].forEach((id) => $(id).classList.add('escondido')); }
    const ret = temGoogle ? lerRetornoDoGoogle() : null;
    if (ret && ret.ok) { definirSessao({ modo: 'google' }); guardar.apagar('shape-renovou'); }
    if (ret && ret.erro) {
      const mg = migracao();
      if (mg && mg.de === 'local' && locais.some((x) => x.id === mg.id)) {
        // desistiu de passar para o Google: continua sem conta, como estava
        guardar.apagar(CHAVE_MIGRAR); definirSessao({ modo: 'local', id: mg.id }); abrirApp();
        avisar('Você continua sem conta, neste aparelho.'); return;
      }
      if (mg && mg.de === 'google') guardar.apagar(CHAVE_MIGRAR);
      const jaEntrou = ehGoogle() && !!conta;
      if (jaEntrou && (ret.erro === 'interaction_required' || ret.erro === 'login_required' || ret.erro === 'consent_required')) {
        ultimoErro = 'Toque em "Sincronizar" para entrar de novo no Google.';
        abrirApp(); return;
      }
      if (jaEntrou && ret.erro === 'access_denied') { abrirApp(); return; }
      if (!jaEntrou) definirSessao(null);
      mostrar('login');
      $('msg-login').className = 'msg erro';
      $('msg-login').textContent = ret.erro === 'access_denied' ? 'Você cancelou a entrada com o Google.'
        : ret.erro === 'sem_drive' ? 'Para guardar seus dados, marque a permissão do Google Drive ao entrar.'
        : 'Não foi possível entrar (' + ret.erro + '). Tente de novo.';
      return;
    }
    if (ehLocal() && !usuarioLocal()) definirSessao(null); // usuário apagado
    if (ehGoogle() && !temGoogle) definirSessao(null);
    if (ehLocal() || (ehGoogle() && (tokenValido() || conta))) { abrirApp(); return; }
    definirSessao(null);
    mostrar('login');
  })();

  // ---------- Ponte para o relatório em PDF (relatorio.js) ----------
  // O relatório fica em outro arquivo e só LÊ os dados por aqui; para salvar no Drive usa o mesmo acesso do app.
  async function salvarNoDrive(blob, nome) {
    if (!tokenValido()) throw new ErroGoogle(401, 'token');
    const corpo = new FormData();
    corpo.append('metadata', new Blob([JSON.stringify({ name: nome, mimeType: 'application/pdf' })], { type: 'application/json' }));
    corpo.append('file', blob);
    const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', { method: 'POST', headers: { Authorization: 'Bearer ' + token.valor }, body: corpo });
    if (!r.ok) throw new ErroGoogle(r.status, 'upload');
    return r.json();
  }
  window.GINGA = {
    estado: () => estado, pref, prefNum, perfilNoDia, metasDia, metasDoDia, totalDoDia, totaisDieta, modulosAtivos, nomeAtividade,
    nomeUsuario: () => { const u = usuarioLocal(); return u ? u.nome : (conta && conta.nome) || ''; },
    ehGoogle, abrirFolha, fecharFolha, avisar, salvarNoDrive,
  };

  // Menu de baixo: é um componente só, fora da área que rola, com a mesma altura em todas as páginas.
  // No app instalado do iPhone, o iOS às vezes deixa uma faixa no fim da tela fora da página
  // (a página fica mais baixa que a tela). Quando a faixa existe, ela já faz o papel da área do "risquinho"
  // e o menu tira o espaço extra de baixo. A conta é feita só ao abrir o app ou girar a tela,
  // nunca ao trocar de página, para o menu não mudar de lugar entre as páginas.
  function colarMenu() {
    const menu = document.querySelector('.menu');
    if (!menu) return;
    let faixa = 0;
    if (navigator.standalone && window.innerWidth < 820) {
      const retrato = window.matchMedia('(orientation: portrait)').matches;
      faixa = Math.round((retrato ? screen.height : screen.width) - window.innerHeight);
    }
    menu.classList.toggle('sem-folga', faixa > 1 && faixa < 120);
  }
  ['resize', 'orientationchange', 'pageshow', 'load'].forEach((ev) => window.addEventListener(ev, () => setTimeout(colarMenu, 60)));
  colarMenu();

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // Atualização automática: procura versão nova ao abrir/voltar para o app e a cada 30 min.
    // Quando chega uma versão nova, mostra o aviso "Nova versão disponível — Atualizar".
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      const procurar = () => reg.update().catch(() => {});
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') procurar(); });
      window.addEventListener('focus', procurar);
      setInterval(procurar, 30 * 60 * 1000);
    }).catch(() => {});
    let jaTinhaVersao = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (jaTinhaVersao) $('nova-versao').classList.remove('escondido');
      jaTinhaVersao = true;
    });
    $('nv-atualizar').addEventListener('click', () => location.reload());
  }
})();
