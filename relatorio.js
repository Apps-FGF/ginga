/* G/inga — Relatório de período em PDF.
 *
 * Fica num arquivo separado do app.js de propósito: aqui só se LÊ os dados (via window.GINGA,
 * que o app.js expõe no fim) e se monta o PDF. Nada é gravado na planilha.
 *
 * O PDF é gerado no próprio aparelho, com a biblioteca jsPDF (vendor/jspdf.umd.min.js) e a fonte Jost
 * (fonts/jost-400.ttf e jost-500.ttf). Os dois só são baixados na primeira vez que a pessoa gera um relatório.
 * Depois a pessoa compartilha/baixa o arquivo ou salva no Google Drive dela (modo Google).
 *
 * Análises: cada uma cita a fonte científica no texto ([n]) e a lista completa fica no fim do PDF (REFS).
 * Para ajustar uma análise, procure a função secaoXxx correspondente.
 */
(function () {
  'use strict';

  // ---------- datas ----------
  const dd = (n) => String(n).padStart(2, '0');
  const iso = (d) => d.getFullYear() + '-' + dd(d.getMonth() + 1) + '-' + dd(d.getDate());
  const hoje = () => iso(new Date());
  const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const dataBR = (dia) => { const [a, m, d] = dia.split('-'); return d + '/' + m + '/' + a; };
  const curta = (dia) => { const [, m, d] = dia.split('-'); return d + '/' + m; };
  const inicioSemana = (dia) => { const d = new Date(dia + 'T12:00:00'); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return iso(d); };
  const entre = (ini, fim) => { const r = []; for (let d = ini; d <= fim; d = somaDias(d, 1)) r.push(d); return r; };
  const num = (v, casas) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas || 0, maximumFractionDigits: casas || 0 });
  const pct = (v) => num(v * 100) + '%';
  const sinal = (v, casas) => (v > 0 ? '+' : v < 0 ? '−' : '') + num(Math.abs(v), casas);
  const soma = (l, f) => l.reduce((a, x) => a + (Number(f(x)) || 0), 0);
  const media = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0);
  const desvio = (l) => { if (l.length < 2) return 0; const m = media(l); return Math.sqrt(l.reduce((a, b) => a + (b - m) * (b - m), 0) / l.length); };

  // ---------- Referências (aparecem numeradas no fim do PDF) ----------
  const REFS = {
    oms: 'Bull FC et al. World Health Organization 2020 guidelines on physical activity and sedentary behaviour. Br J Sports Med. 2020;54(24):1451-62.',
    borg: 'Borg GA. Psychophysical bases of perceived exertion. Med Sci Sports Exerc. 1982;14(5):377-81.',
    foster01: 'Foster C et al. A new approach to monitoring exercise training. J Strength Cond Res. 2001;15(1):109-15.',
    foster98: 'Foster C. Monitoring training in athletes with reference to overtraining syndrome. Med Sci Sports Exerc. 1998;30(7):1164-8.',
    schoenfeld17: 'Schoenfeld BJ, Ogborn D, Krieger JW. Dose-response relationship between weekly resistance training volume and increases in muscle mass: a systematic review and meta-analysis. J Sports Sci. 2017;35(11):1073-82.',
    bell23: 'Bell L et al. Integrating deloading into strength and physique sports training programmes: an international Delphi consensus approach. Sports Med Open. 2023;9:87.',
    lesuer: 'LeSuer DA, McCormick JH, Mayhew JL, Wasserstein RL, Arnold MD. The accuracy of prediction equations for estimating 1-RM performance in the bench press, squat, and deadlift. J Strength Cond Res. 1997;11(4):211-3.',
    efsa: 'EFSA Panel on Dietetic Products, Nutrition and Allergies. Scientific opinion on dietary reference values for water. EFSA Journal. 2010;8(3):1459.',
    morton: 'Morton RW et al. A systematic review, meta-analysis and meta-regression of the effect of protein supplementation on resistance training-induced gains in muscle mass and strength in healthy adults. Br J Sports Med. 2018;52(6):376-84.',
    aragon: 'Schoenfeld BJ, Aragon AA. How much protein can the body use in a single meal for muscle-building? Implications for daily protein distribution. J Int Soc Sports Nutr. 2018;15:10.',
    iom: 'Institute of Medicine. Dietary Reference Intakes for Energy, Carbohydrate, Fiber, Fat, Fatty Acids, Cholesterol, Protein, and Amino Acids. Washington (DC): National Academies Press; 2005.',
    acucar: 'World Health Organization. Guideline: sugars intake for adults and children. Geneva: WHO; 2015.',
    mifflin: 'Mifflin MD et al. A new predictive equation for resting energy expenditure in healthy individuals. Am J Clin Nutr. 1990;51(2):241-7.',
  };

  // ---------- 1. Juntar os números do período ----------
  function coletar(ini, fim) {
    const G = window.GINGA; const E = G.estado();
    const dias = entre(ini, fim);
    const nDias = dias.length;
    const dentro = (d) => d >= ini && d <= fim;
    const ativos = G.modulosAtivos();
    const r = { ini, fim, nDias, nome: G.nomeUsuario(), ativos };

    // semanas (segunda a domingo) que tocam o período; "dias" = quantos dias dela estão no período
    const semanas = [];
    dias.forEach((d) => { const s = inicioSemana(d); let w = semanas[semanas.length - 1]; if (!w || w.ini !== s) { w = { ini: s, dias: [] }; semanas.push(w); } w.dias.push(d); });
    semanas.forEach((w) => { w.cheia = w.dias.length === 7; });
    r.semanas = semanas;

    // corpo
    const perfis = E.perfil.slice().sort((a, b) => (a.registrado_em < b.registrado_em ? -1 : 1));
    const pIni = G.perfilNoDia(ini) || perfis.find((p) => dentro(String(p.registrado_em).slice(0, 10)));
    const pFim = G.perfilNoDia(fim);
    r.corpo = { ini: pIni, fim: pFim, registros: perfis.filter((p) => dentro(String(p.registrado_em).slice(0, 10))).length };

    // treinos
    const treinos = E.treinos.filter((t) => dentro(t.dia)).sort((a, b) => ((a.dia + (a.hora || '')) < (b.dia + (b.hora || '')) ? -1 : 1));
    const exDoTreino = {}; E.treinoEx.forEach((x) => { (exDoTreino[x.treino_id] = exDoTreino[x.treino_id] || []).push(x); });
    const ehForca = (t) => t.tipo === 'musculacao' || !!(exDoTreino[t.id] && exDoTreino[t.id].length);
    const metaMin = G.prefNum('meta_treino_min') === null ? 150 : G.prefNum('meta_treino_min');
    r.treino = {
      lista: treinos, metaMin,
      minutos: soma(treinos, (t) => t.minutos), kcal: soma(treinos, (t) => t.kcal_ativas), km: soma(treinos, (t) => t.distancia_km),
      comEsforco: treinos.filter((t) => Number(t.esforco) > 0).length,
    };
    const porAtiv = {};
    treinos.forEach((t) => { const n = G.nomeAtividade(t) || 'Outro'; const a = porAtiv[n] = porAtiv[n] || { nome: n, n: 0, min: 0 }; a.n++; a.min += Number(t.minutos) || 0; });
    r.treino.atividades = Object.values(porAtiv).sort((a, b) => b.min - a.min);
    semanas.forEach((w) => {
      const ts = treinos.filter((t) => w.dias.indexOf(t.dia) >= 0);
      w.treinos = ts.length; w.min = soma(ts, (t) => t.minutos); w.forca = ts.filter(ehForca).length;
      w.diasForca = new Set(ts.filter(ehForca).map((t) => t.dia)).size;
      w.meta = metaMin * w.dias.length / 7;
      // carga da sessão (Foster): minutos × esforço 0-10; só vale se TODAS as sessões da semana têm esforço
      w.todasComEsforco = ts.length > 0 && ts.every((t) => Number(t.esforco) > 0);
      w.carga = soma(ts, (t) => (Number(t.minutos) || 0) * (Number(t.esforco) || 0));
      if (w.cheia && w.todasComEsforco) {
        const porDia = w.dias.map((d) => soma(ts.filter((t) => t.dia === d), (t) => t.minutos * t.esforco));
        const sd = desvio(porDia);
        if (sd > 0) { w.monotonia = media(porDia) / sd; w.strain = w.carga * w.monotonia; }
      }
    });

    // musculação: séries de trabalho (aquecimento não conta)
    const linhas = [];
    treinos.forEach((t) => (exDoTreino[t.id] || []).forEach((x) => linhas.push(Object.assign({ dia: t.dia }, x))));
    const trabalho = linhas.filter((x) => x.tipo_serie !== 'aquecimento');
    const vl = (x) => (Number(x.series) || 0) * (Number(x.repeticoes) || 0) * (Number(x.carga_kg) || 0);
    semanas.forEach((w) => { const ls = trabalho.filter((x) => w.dias.indexOf(x.dia) >= 0); w.series = soma(ls, (x) => x.series); w.volume = soma(ls, vl); });
    // deload: semana cheia com volume 30% ou mais abaixo da média das (até) 3 semanas anteriores com treino
    // (as semanas anteriores podem estar antes do período: usa todos os treinos registrados)
    const volSemana = {};
    E.treinos.forEach((t) => (exDoTreino[t.id] || []).forEach((x) => { if (x.tipo_serie === 'aquecimento') return; const s = inicioSemana(t.dia); volSemana[s] = (volSemana[s] || 0) + vl(x); }));
    semanas.forEach((w) => {
      const ant = [1, 2, 3].map((k) => volSemana[somaDias(w.ini, -7 * k)] || 0).filter((v) => v > 0).map((v) => ({ volume: v }));
      if (w.cheia && ant.length >= 2) { const m = media(ant.map((s) => s.volume)); if (m > 0 && w.volume < m * 0.7) w.deload = 1 - w.volume / m; }
    });
    const semanasEquiv = nDias / 7;
    const porGrupo = {};
    trabalho.forEach((x) => { const g = x.grupo || 'Sem grupo'; porGrupo[g] = (porGrupo[g] || 0) + (Number(x.series) || 0); });
    r.forca = {
      temDados: trabalho.length > 0, sessoes: new Set(trabalho.map((x) => x.treino_id)).size,
      series: soma(trabalho, (x) => x.series), volume: soma(trabalho, vl),
      grupos: Object.keys(porGrupo).map((g) => ({ nome: g, total: porGrupo[g], semana: porGrupo[g] / Math.max(1, semanasEquiv) })).sort((a, b) => b.semana - a.semana),
    };
    // exercícios mais feitos e 1RM estimado (Epley, só séries de 1 a 10 repetições com carga)
    const porEx = {};
    trabalho.forEach((x) => {
      const k = x.exercicio_id || x.exercicio; if (!k) return;
      const e = porEx[k] = porEx[k] || { nome: x.exercicio || k, grupo: x.grupo || '', sessoes: {}, series: 0, cargaMax: 0 };
      e.series += Number(x.series) || 0;
      const c = Number(x.carga_kg) || 0, rep = Number(x.repeticoes) || 0;
      if (c > e.cargaMax) e.cargaMax = c;
      const s = e.sessoes[x.treino_id] = e.sessoes[x.treino_id] || { dia: x.dia, rm: 0 };
      if (c > 0 && rep >= 1 && rep <= 10) s.rm = Math.max(s.rm, c * (1 + rep / 30));
    });
    r.forca.exercicios = Object.values(porEx).map((e) => {
      const ss = Object.values(e.sessoes).sort((a, b) => (a.dia < b.dia ? -1 : 1));
      const comRm = ss.filter((s) => s.rm > 0);
      const o = { nome: e.nome, grupo: e.grupo, sessoes: ss.length, series: e.series, cargaMax: e.cargaMax };
      if (comRm.length >= 2) { o.rmIni = comRm[0].rm; o.rmFim = comRm[comRm.length - 1].rm; o.var = o.rmFim / o.rmIni - 1; }
      return o;
    }).sort((a, b) => b.sessoes - a.sessoes || b.series - a.series).slice(0, 10);

    // água (só a partir do primeiro registro de água da pessoa)
    const primeiraAgua = E.agua.reduce((m, x) => (!m || x.dia < m ? x.dia : m), '');
    const diasAgua = primeiraAgua ? dias.filter((d) => d >= primeiraAgua) : [];
    r.agua = {
      ativo: ativos.indexOf('hidratacao') >= 0,
      dias: diasAgua.map((d) => { const m = G.metasDoDia(d); const t = G.totalDoDia(d); return { dia: d, total: t, minima: m.minima, recomendada: m.recomendada, sit: t >= m.recomendada ? 'excelente' : t >= m.minima ? 'bom' : 'ruim' }; }),
    };

    // alimentação (só dias com alguma refeição registrada)
    const refs = E.refeicoes.filter((x) => dentro(x.dia));
    const diasDieta = dias.filter((d) => refs.some((x) => x.dia === d));
    const dDia = diasDieta.map((d) => {
      const t = G.totaisDieta(d); const m = G.metasDia(d); const peso = m.perfil && m.perfil.peso_kg;
      return { dia: d, t, meta: m, peso, saldo: m.gasto ? t.kcal - m.gasto : null };
    });
    const refeicoes = {}; refs.forEach((x) => { const k = x.dia + '|' + x.refeicao; const o = refeicoes[k] = refeicoes[k] || { dia: x.dia, prot: 0 }; o.prot += Number(x.proteina_g) || 0; });
    const listaRef = Object.values(refeicoes).map((o) => { const p = G.perfilNoDia(o.dia); return Object.assign(o, { gkg: p && p.peso_kg ? o.prot / p.peso_kg : null }); });
    r.dieta = { ativo: ativos.indexOf('dieta') >= 0, dias: dDia, refeicoes: listaRef };

    // suplementos
    const sups = E.supDia.filter((x) => dentro(x.dia));
    const porSup = {};
    sups.forEach((x) => { const k = x.suplemento || x.suplemento_id; const o = porSup[k] = porSup[k] || { nome: k, dias: new Set(), unidades: 0, mg: 0 }; o.dias.add(x.dia); o.unidades += Number(x.unidades) || 0; o.mg += Number(x.mg) || 0; });
    r.sup = { ativo: ativos.indexOf('suplementacao') >= 0, lista: Object.values(porSup).map((o) => Object.assign(o, { nDias: o.dias.size })).sort((a, b) => b.nDias - a.nDias) };
    return r;
  }

  // ---------- 2. Desenho do PDF ----------
  // Papel claro para imprimir e ler bem; a marca G/inga aparece na faixa grafite do topo (G branco, "/" verde).
  const COR = {
    tinta: '#141416', suave: '#6b6b70', linha: '#e2e2e6', fundoCard: '#f4f4f6', grafite: '#0b0b0c',
    verde: '#3ccb7f', verdeEscuro: '#1f8a52', amarelo: '#f5b82e', vermelho: '#ff5f5f', cinzaBarra: '#c7c7cc',
  };
  const SIT = { excelente: { cor: COR.verde, nome: 'Excelente' }, bom: { cor: COR.amarelo, nome: 'Bom' }, ruim: { cor: COR.vermelho, nome: 'Ruim' } };
  const A4 = { w: 210, h: 297 }; const MX = 16; const LARG = A4.w - 2 * MX; const TOPO = 20; const BASE = A4.h - 16;

  function Pdf(doc) {
    this.doc = doc; this.y = TOPO; this.refs = []; this.fonte = doc.getFontList().Jost ? 'Jost' : 'helvetica';
  }
  Pdf.prototype = {
    ref(chave) { let i = this.refs.indexOf(chave); if (i < 0) { this.refs.push(chave); i = this.refs.length - 1; } return '[' + (i + 1) + ']'; },
    f(peso, tam, cor) { this.doc.setFont(this.fonte, peso === 500 ? 'bold' : 'normal'); this.doc.setFontSize(tam); this.doc.setTextColor(cor || COR.tinta); },
    novaPagina() { this.doc.addPage(); this.y = TOPO; },
    cabe(h) { if (this.y + h > BASE) this.novaPagina(); },
    // texto corrido com quebra de linha
    par(txt, o) {
      o = o || {}; this.f(o.peso || 400, o.tam || 9.5, o.cor || COR.tinta);
      const larg = o.larg || LARG; const lh = (o.tam || 9.5) * 0.44;
      const ls = this.doc.splitTextToSize(txt, larg);
      ls.forEach((l) => { this.cabe(lh); this.doc.text(l, o.x || MX, this.y + lh * 0.75); this.y += lh; });
      this.y += o.depois === undefined ? 1.6 : o.depois;
    },
    titulo(txt, sub) {
      this.cabe(24); this.y += 4;
      this.doc.setFillColor(COR.verde); this.doc.rect(MX, this.y + 0.6, 1.2, 5.2, 'F');
      this.f(500, 13.5); this.doc.text(txt, MX + 4, this.y + 5);
      this.y += 9;
      if (sub) this.par(sub, { cor: COR.suave, tam: 9 });
    },
    sub(txt) { this.cabe(14); this.y += 1.5; this.f(500, 10.5); this.doc.text(txt, MX, this.y + 4); this.y += 7; },
    item(txt) { // marcador
      this.f(400, 9.5); const ls = this.doc.splitTextToSize(txt, LARG - 5); const lh = 4.2;
      ls.forEach((l, i) => { this.cabe(lh); if (!i) { this.doc.setFillColor(COR.verde); this.doc.circle(MX + 1.2, this.y + 2.1, 0.75, 'F'); } this.f(400, 9.5); this.doc.text(l, MX + 4.5, this.y + 3.1); this.y += lh; });
      this.y += 1;
    },
    // quadrinhos de números grandes
    cartoes(lista) {
      const n = lista.length; const gap = 3; const w = (LARG - gap * (n - 1)) / n; const h = 20;
      this.cabe(h + 4);
      lista.forEach((c, i) => {
        const x = MX + i * (w + gap);
        this.doc.setFillColor(COR.fundoCard); this.doc.roundedRect(x, this.y, w, h, 2.5, 2.5, 'F');
        this.f(400, 8, COR.suave); this.doc.text(c[0], x + 3.5, this.y + 5.5);
        this.f(500, 14); this.doc.text(String(c[1]), x + 3.5, this.y + 12.6);
        if (c[2]) { this.f(400, 7.5, COR.suave); this.doc.text(this.doc.splitTextToSize(c[2], w - 6)[0], x + 3.5, this.y + 17); }
      });
      this.y += h + 4;
    },
    // tabela simples: cols = [{t, w, alinha}], linhas = [[...]]
    tabela(cols, linhas, o) {
      o = o || {}; const lh = 6; const tot = cols.reduce((a, c) => a + c.w, 0); const esc = LARG / tot;
      const cab = () => {
        this.f(500, 8, COR.suave); let x = MX;
        cols.forEach((c) => { const w = c.w * esc; this.doc.text(c.t, c.alinha === 'd' ? x + w - 1.5 : x + 1.5, this.y + 4, { align: c.alinha === 'd' ? 'right' : 'left' }); x += w; });
        this.y += lh; this.doc.setDrawColor(COR.linha); this.doc.setLineWidth(0.3); this.doc.line(MX, this.y, MX + LARG, this.y);
      };
      this.cabe(lh * Math.min(3, linhas.length + 1)); cab();
      linhas.forEach((l) => {
        if (this.y + lh > BASE) { this.novaPagina(); cab(); }
        let x = MX;
        cols.forEach((c, i) => {
          const w = c.w * esc; const v = l[i];
          if (v && typeof v === 'object' && v.sit) { // bolinha de situação + texto
            this.doc.setFillColor(SIT[v.sit].cor); this.doc.circle(x + 3, this.y + 3, 1.1, 'F');
            this.f(400, 8.5); this.doc.text(v.txt || SIT[v.sit].nome, x + 5.5, this.y + 4.1);
          } else {
            this.f(400, 8.5, v && v.cor ? v.cor : COR.tinta); const t = this.doc.splitTextToSize(String(v && typeof v === 'object' ? v.txt : (v === undefined || v === null ? '' : v)), w - 3)[0] || '';
            this.doc.text(t, c.alinha === 'd' ? x + w - 1.5 : x + 1.5, this.y + 4.1, { align: c.alinha === 'd' ? 'right' : 'left' });
          }
          x += w;
        });
        this.y += lh; this.doc.setDrawColor(COR.linha); this.doc.setLineWidth(0.15); this.doc.line(MX, this.y, MX + LARG, this.y);
      });
      this.y += o.depois === undefined ? 4 : o.depois;
    },
    legenda(itens) { // [[cor, texto, tracejado?]]
      this.cabe(6); let x = MX; this.f(400, 8, COR.suave);
      itens.forEach((it) => {
        if (it[2]) { this.doc.setDrawColor(it[0]); this.doc.setLineWidth(0.5); if (it[2] === true) this.doc.setLineDashPattern([1.2, 0.8], 0); this.doc.line(x, this.y + 2.2, x + 5, this.y + 2.2); this.doc.setLineDashPattern([], 0); }
        else { this.doc.setFillColor(it[0]); this.doc.roundedRect(x, this.y + 0.7, 3.2, 3.2, 0.6, 0.6, 'F'); }
        this.f(400, 8, COR.suave); this.doc.text(it[1], x + 6, this.y + 3.3); x += 6 + this.doc.getTextWidth(it[1]) + 6;
      });
      this.y += 6;
    },
    // gráfico de colunas: valores, rótulos do eixo x, cores (uma por coluna) e linhas de referência
    colunas(o) {
      const h = o.h || 42; const eixoW = 12; this.cabe(h + 10);
      const x0 = MX + eixoW, w = LARG - eixoW, y0 = this.y + 2, yb = y0 + h;
      const max0 = Math.max(1, ...o.valores, ...(o.refs || []).map((r) => r.v || 0), ...(o.refsPorBarra || []).flat().map((r) => r || 0));
      const passo = passoBonito(max0 / 3); const max = Math.ceil(max0 / passo) * passo;
      const Y = (v) => yb - (v / max) * h;
      this.doc.setLineWidth(0.15); this.doc.setDrawColor(COR.linha); this.f(400, 7, COR.suave);
      for (let v = 0; v <= max + 1e-9; v += passo) { this.doc.line(x0, Y(v), x0 + w, Y(v)); this.doc.text(num(v / (o.div || 1), o.casasEixo || 0), x0 - 1.5, Y(v) + 1, { align: 'right' }); }
      const n = o.valores.length; const slot = w / n; const bw = Math.max(0.6, Math.min(slot * 0.68, 14)); const gap = (slot - bw) / 2;
      o.valores.forEach((v, i) => {
        const x = x0 + i * slot + gap;
        if (v > 0) { this.doc.setFillColor((o.cores && o.cores[i]) || COR.verde); const top = Y(v); const r = Math.min(0.8, bw / 2, (yb - top) / 2); this.doc.roundedRect(x, top, bw, yb - top, r, r, 'F'); this.doc.rect(x, Math.max(top, yb - 1), bw, Math.min(1, yb - top), 'F'); }
        if (o.refsPorBarra && o.refsPorBarra[i]) o.refsPorBarra[i].forEach((rv, k) => { if (!rv) return; this.doc.setDrawColor(k ? COR.tinta : COR.suave); this.doc.setLineWidth(0.35); this.doc.line(x - gap * 0.4, Y(rv), x + bw + gap * 0.4, Y(rv)); });
        if (o.rotulos[i] && (!o.cada || i % o.cada === 0)) { this.f(400, 6.8, COR.suave); this.doc.text(o.rotulos[i], x + bw / 2, yb + 3.6, { align: 'center' }); }
        if (o.valorEmCima && v > 0) { this.f(400, 6.8, COR.tinta); this.doc.text(o.valorEmCima(v), x + bw / 2, Y(v) - 1.2, { align: 'center' }); }
      });
      (o.refs || []).forEach((r) => {
        if (!r.v) return; this.doc.setDrawColor(r.cor || COR.tinta); this.doc.setLineWidth(0.4); this.doc.setLineDashPattern([1.5, 1], 0);
        this.doc.line(x0, Y(r.v), x0 + w, Y(r.v)); this.doc.setLineDashPattern([], 0);
      });
      this.doc.setDrawColor(COR.cinzaBarra); this.doc.setLineWidth(0.3); this.doc.line(x0, yb, x0 + w, yb);
      this.y = yb + 7;
    },
    // barras deitadas (ex.: séries por grupo muscular), com uma linha de referência
    barras(itens, o) {
      const lh = 6; const rotW = 34; const x0 = MX + rotW, w = LARG - rotW - 14;
      const max = Math.max(o.ref || 0, ...itens.map((i) => i.v)) * 1.08 || 1;
      this.cabe(lh * Math.min(itens.length, 4) + 4);
      const yIni = this.y;
      itens.forEach((it) => {
        if (this.y + lh > BASE) this.novaPagina();
        this.f(400, 8.5); this.doc.text(this.doc.splitTextToSize(it.nome, rotW - 2)[0], MX, this.y + 4);
        const bw = (it.v / max) * w;
        if (bw > 0) { this.doc.setFillColor(it.cor || COR.verde); this.doc.roundedRect(x0, this.y + 1.2, bw, 3.6, 0.8, 0.8, 'F'); this.doc.rect(x0, this.y + 1.2, Math.min(1, bw), 3.6, 'F'); }
        this.f(400, 8, COR.tinta); this.doc.text(it.txt, x0 + bw + 1.5, this.y + 4);
        this.y += lh;
      });
      if (o.ref && this.y > yIni) { const xr = x0 + (o.ref / max) * w; this.doc.setDrawColor(COR.tinta); this.doc.setLineWidth(0.4); this.doc.setLineDashPattern([1.5, 1], 0); this.doc.line(xr, Math.max(TOPO, this.y - lh * itens.length), xr, this.y); this.doc.setLineDashPattern([], 0); }
      this.y += 3;
    },
  };
  function passoBonito(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); const f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }

  function capa(P, r) {
    const d = P.doc;
    d.setFillColor(COR.grafite); d.rect(0, 0, A4.w, 34, 'F');
    P.f(500, 24, '#ffffff'); d.text('G', MX, 21);
    let x = MX + d.getTextWidth('G'); P.f(500, 24, COR.verde); d.text('/', x, 21);
    x += d.getTextWidth('/'); P.f(500, 24, '#ffffff'); d.text('inga', x, 21);
    P.f(400, 8.5, '#8e8e93'); d.text('by G./LAB', MX, 27.5);
    P.f(500, 11, '#ffffff'); d.text('Relatório do período', A4.w - MX, 17, { align: 'right' });
    P.f(400, 9, '#c7c7cc'); d.text(dataBR(r.ini) + ' a ' + dataBR(r.fim) + ' · ' + r.nDias + (r.nDias === 1 ? ' dia' : ' dias'), A4.w - MX, 23, { align: 'right' });
    if (r.nome) d.text(r.nome, A4.w - MX, 28.5, { align: 'right' });
    P.y = 42;
  }

  // ---------- 3. Seções (cada uma é uma análise; ajuste aqui) ----------
  function secaoResumo(P, r) {
    const c = [];
    const t = r.treino;
    if (r.ativos.indexOf('treino') >= 0 || t.lista.length) c.push(['Treinos', num(t.lista.length), num(t.minutos) + ' min no total']);
    if (r.agua.dias.length) { const m = media(r.agua.dias.map((x) => x.total)); c.push(['Água por dia', num(m / 1000, 1) + ' L', 'média de ' + r.agua.dias.length + ' dias']); }
    if (r.dieta.dias.length) { const m = media(r.dieta.dias.map((x) => x.t.proteina_g)); c.push(['Proteína por dia', num(m) + ' g', r.dieta.dias.length + ' dias com refeições']); }
    const ci = r.corpo.ini, cf = r.corpo.fim;
    if (cf && cf.peso_kg) c.push(['Peso', num(cf.peso_kg, 1) + ' kg', ci && ci !== cf && ci.peso_kg ? sinal(cf.peso_kg - ci.peso_kg, 1) + ' kg no período' : 'último registro']);
    if (c.length) P.cartoes(c.slice(0, 4));

    // destaques automáticos (frases curtas)
    const dest = [];
    const semCheias = r.semanas.filter((w) => w.cheia);
    if (semCheias.length && (t.lista.length || r.ativos.indexOf('treino') >= 0)) {
      const ok = semCheias.filter((w) => w.min >= t.metaMin).length;
      dest.push('Meta de ' + num(t.metaMin) + ' min de atividade por semana: batida em ' + ok + ' de ' + semCheias.length + (semCheias.length === 1 ? ' semana completa.' : ' semanas completas.'));
      const forca2 = semCheias.filter((w) => w.diasForca >= 2).length;
      dest.push('Fortalecimento muscular em 2 dias ou mais: ' + forca2 + ' de ' + semCheias.length + (semCheias.length === 1 ? ' semana.' : ' semanas.'));
    }
    if (r.agua.dias.length) { const ok = r.agua.dias.filter((x) => x.total >= x.minima).length; dest.push('Água: ' + ok + ' de ' + r.agua.dias.length + ' dias com pelo menos a meta mínima.'); }
    const dP = r.dieta.dias.filter((x) => x.meta.proteina);
    if (dP.length) { const ok = dP.filter((x) => x.t.proteina_g >= x.meta.proteina).length; dest.push('Proteína: meta batida em ' + ok + ' de ' + dP.length + ' dias com refeições registradas.'); }
    const prog = r.forca.exercicios.filter((e) => e.var !== undefined);
    if (prog.length) { const sub = prog.filter((e) => e.var > 0.01).length; dest.push('Força: ' + sub + ' de ' + prog.length + ' exercícios acompanhados com 1RM estimado em alta.'); }
    const del = r.semanas.filter((w) => w.deload);
    if (del.length) dest.push('Semana com carga reduzida (possível deload): ' + del.map((w) => curta(w.ini)).join(', ') + '.');
    if (dest.length) { P.sub('Destaques'); dest.forEach((x) => P.item(x)); }
    if (!c.length && !dest.length) P.par('Não há registros neste período.', { cor: COR.suave });
  }

  function secaoCorpo(P, r) {
    const a = r.corpo.ini, b = r.corpo.fim; if (!b) return;
    P.titulo('Corpo', r.corpo.registros ? r.corpo.registros + (r.corpo.registros === 1 ? ' atualização do perfil' : ' atualizações do perfil') + ' no período.' : 'Sem atualização do perfil no período; valores do último registro.');
    const lin = [];
    const campo = (nome, k, un, casas) => { if (!(b[k] > 0)) return; lin.push([nome, a && a[k] > 0 ? num(a[k], casas) + un : '—', num(b[k], casas) + un, a && a[k] > 0 ? sinal(b[k] - a[k], casas) + un : '—']); };
    campo('Peso', 'peso_kg', ' kg', 1); campo('IMC', 'imc', '', 1); campo('Gordura corporal', 'pct_gordura', '%', 1); campo('Massa magra', 'massa_magra_kg', ' kg', 1);
    P.tabela([{ t: '', w: 40 }, { t: 'Início (' + curta(r.ini) + ')', w: 30, alinha: 'd' }, { t: 'Fim (' + curta(r.fim) + ')', w: 30, alinha: 'd' }, { t: 'Diferença', w: 30, alinha: 'd' }], lin);
  }

  function secaoTreino(P, r) {
    const t = r.treino; if (!t.lista.length && r.ativos.indexOf('treino') < 0) return;
    P.titulo('Treino', t.lista.length + (t.lista.length === 1 ? ' treino' : ' treinos') + ', ' + num(t.minutos) + ' min' + (t.kcal ? ', ' + num(t.kcal) + ' kcal ativas' : '') + (t.km ? ', ' + num(t.km, 1) + ' km' : '') + '.');
    if (!t.lista.length) { P.par('Nenhum treino registrado no período.', { cor: COR.suave }); return; }

    P.sub('Minutos por semana');
    P.colunas({ valores: r.semanas.map((w) => w.min), rotulos: r.semanas.map((w) => curta(w.ini) + (w.cheia ? '' : '*')), refsPorBarra: r.semanas.map((w) => [null, w.meta]), valorEmCima: (v) => num(v) });
    P.legenda([[COR.verde, 'Minutos de treino'], [COR.tinta, 'Sua meta (' + num(t.metaMin) + ' min/sem.)', 'linha']]);
    P.par('A OMS recomenda de 150 a 300 minutos de atividade moderada por semana (ou 75 a 150 de vigorosa) e fortalecimento muscular em 2 dias ou mais ' + P.ref('oms') + '. * Semana incompleta no período: a meta foi proporcional aos dias.', { cor: COR.suave, tam: 8.5 });

    P.tabela([{ t: 'Semana', w: 22 }, { t: 'Treinos', w: 16, alinha: 'd' }, { t: 'Minutos', w: 18, alinha: 'd' }, { t: 'Meta', w: 26 }, { t: 'Dias de força', w: 22, alinha: 'd' }, { t: 'Carga (UA)', w: 20, alinha: 'd' }, { t: 'Monotonia', w: 18, alinha: 'd' }],
      r.semanas.map((w) => [curta(w.ini) + (w.cheia ? '' : '*'), num(w.treinos), num(w.min),
        { sit: w.min >= w.meta ? 'excelente' : w.min >= w.meta * 0.8 ? 'bom' : 'ruim', txt: w.min >= w.meta ? 'Batida' : w.min >= w.meta * 0.8 ? 'Quase' : 'Abaixo' },
        num(w.diasForca), w.carga ? (w.todasComEsforco ? '' : '~') + num(w.carga) : '—', w.monotonia ? num(w.monotonia, 1) : '—']));
    P.par('Carga da sessão = minutos × esforço (escala de 0 a 10 de Borg) ' + P.ref('borg') + ', método de Foster ' + P.ref('foster01') + '; o total da semana é em unidades arbitrárias (UA). Monotonia = média ÷ desvio-padrão da carga dos 7 dias; acima de 2,0 junto com carga alta foi associada a mais doenças e mal-estar em atletas ' + P.ref('foster98') + '. Só é calculada em semanas completas em que todos os treinos têm esforço. ~ = algum treino da semana ficou sem esforço, então a carga está subestimada.', { cor: COR.suave, tam: 8.5 });
    if (t.comEsforco < t.lista.length) P.par('Dica: avalie o esforço (1 a 10) em todos os treinos para o relatório calcular a carga e a monotonia. Neste período, ' + t.comEsforco + ' de ' + t.lista.length + ' treinos têm esforço.', { tam: 9 });

    if (t.atividades.length > 1) {
      P.sub('Por atividade');
      P.barras(t.atividades.map((a) => ({ nome: a.nome, v: a.min, txt: num(a.min) + ' min · ' + a.n + (a.n === 1 ? ' treino' : ' treinos') })), {});
    }
  }

  function secaoForca(P, r) {
    const f = r.forca; if (!f.temDados) return;
    P.titulo('Musculação', f.sessoes + (f.sessoes === 1 ? ' sessão' : ' sessões') + ' com exercícios, ' + num(f.series) + ' séries de trabalho (aquecimento não conta).');

    P.sub('Séries por grupo muscular (média por semana)');
    P.barras(f.grupos.map((g) => ({ nome: g.nome, v: g.semana, txt: num(g.semana, 1), cor: g.semana >= 10 ? COR.verde : COR.cinzaBarra })), { ref: 10 });
    P.legenda([[COR.verde, '10 séries ou mais por semana'], [COR.cinzaBarra, 'Menos de 10'], [COR.tinta, 'Referência: 10', true]]);
    P.par('Na meta-análise de Schoenfeld e colegas, 10 ou mais séries semanais por músculo deram mais hipertrofia do que menos de 5 ' + P.ref('schoenfeld17') + '. O grupo é o do exercício principal no cadastro; exercícios que trabalham vários músculos contam só para um.', { cor: COR.suave, tam: 8.5 });

    if (r.semanas.length > 1) {
      P.sub('Volume por semana (séries × repetições × carga)');
      P.colunas({ valores: r.semanas.map((w) => w.volume), rotulos: r.semanas.map((w) => curta(w.ini) + (w.cheia ? '' : '*')), cores: r.semanas.map((w) => (w.deload ? COR.amarelo : COR.verde)), div: 1000, casasEixo: 1, valorEmCima: (v) => num(v / 1000, 1) + ' t' });
      const del = r.semanas.filter((w) => w.deload);
      P.legenda([[COR.verde, 'Volume (toneladas)'], [COR.amarelo, 'Carga reduzida']]);
      P.par((del.length ? 'O app marcou como semana de carga reduzida (possível deload) quem ficou 30% ou mais abaixo da média das 3 semanas anteriores: ' + del.map((w) => curta(w.ini) + ' (' + sinal(-w.deload * 100) + '%)').join(', ') + '. ' : 'Nenhuma semana ficou 30% ou mais abaixo da média das 3 anteriores (critério do app para possível deload). ') +
        'Deload é um período planejado de menor exigência para recuperar e chegar melhor ao bloco seguinte ' + P.ref('bell23') + '. Se não foi planejado, vale olhar o motivo (falta de tempo, dor, cansaço).', { cor: COR.suave, tam: 8.5 });
    }

    if (f.exercicios.length) {
      P.sub('Exercícios mais feitos');
      P.tabela([{ t: 'Exercício', w: 56 }, { t: 'Sessões', w: 15, alinha: 'd' }, { t: 'Séries', w: 14, alinha: 'd' }, { t: 'Carga máx.', w: 19, alinha: 'd' }, { t: '1RM est. início', w: 23, alinha: 'd' }, { t: '1RM est. fim', w: 20, alinha: 'd' }, { t: 'Variação', w: 17, alinha: 'd' }],
        f.exercicios.map((e) => [e.nome, num(e.sessoes), num(e.series), e.cargaMax ? num(e.cargaMax, e.cargaMax % 1 ? 1 : 0) + ' kg' : '—',
          e.rmIni ? num(e.rmIni, 1) + ' kg' : '—', e.rmFim ? num(e.rmFim, 1) + ' kg' : '—',
          e.var === undefined ? '—' : { txt: sinal(e.var * 100, 1) + '%', cor: e.var > 0.01 ? COR.verdeEscuro : e.var < -0.01 ? '#c23b3b' : COR.tinta }]));
      P.par('1RM estimado = carga × (1 + repetições ÷ 30), fórmula de Epley, comparando a primeira e a última sessão do período. Só entram séries de até 10 repetições, onde as fórmulas erram menos ' + P.ref('lesuer') + '. É uma estimativa para acompanhar tendência, não um teste de carga máxima.', { cor: COR.suave, tam: 8.5 });
    }
  }

  function secaoAgua(P, r) {
    const a = r.agua; if (!a.dias.length) return;
    const m = media(a.dias.map((x) => x.total));
    const nMin = a.dias.filter((x) => x.total >= x.minima).length, nRec = a.dias.filter((x) => x.total >= x.recomendada).length;
    P.titulo('Hidratação', 'Média de ' + num(m / 1000, 1) + ' L por dia. ' + nMin + ' de ' + a.dias.length + ' dias na mínima e ' + nRec + ' na recomendada.');
    P.colunas({ valores: a.dias.map((x) => x.total), rotulos: a.dias.map((x) => curta(x.dia)), cada: Math.ceil(a.dias.length / 12), cores: a.dias.map((x) => SIT[x.sit].cor),
      refsPorBarra: a.dias.length <= 45 ? a.dias.map((x) => [x.minima, x.recomendada]) : null, div: 1000, casasEixo: 1 });
    const leg = [[SIT.excelente.cor, 'Bateu a recomendada'], [SIT.bom.cor, 'Entre mínima e recomendada'], [SIT.ruim.cor, 'Abaixo da mínima']];
    if (a.dias.length <= 45) leg.push([COR.suave, 'Mínima', 'linha'], [COR.tinta, 'Recomendada', 'linha']);
    P.legenda(leg);
    P.par('Valores em litros. ' + (a.dias.length <= 45 ? 'Os tracinhos marcam a meta mínima (cinza) e a recomendada (preto) de cada dia. ' : '') +
      'Metas do app: mínima = peso × 30 ml; recomendada = peso × 35 ml + adicional dos treinos. Para comparação, a EFSA considera adequados 2,5 L por dia de água total para homens e 2,0 L para mulheres, contando a água dos alimentos (cerca de 20%) ' + P.ref('efsa') + '.', { cor: COR.suave, tam: 8.5 });
  }

  function secaoDieta(P, r) {
    const d = r.dieta; if (!d.dias.length) { if (d.ativo) { P.titulo('Alimentação'); P.par('Nenhuma refeição registrada no período.', { cor: COR.suave }); } return; }
    const M = (f) => media(d.dias.map(f));
    const kcal = M((x) => x.t.kcal), prot = M((x) => x.t.proteina_g), carb = M((x) => x.t.carbo_g), gord = M((x) => x.t.gordura_g), fib = M((x) => x.t.fibra_g), acAdd = M((x) => x.t.acucar_add_g);
    P.titulo('Alimentação', 'Médias dos ' + d.dias.length + ' dias com refeições registradas (de ' + r.nDias + ' do período). Dias sem registro ficam de fora para não puxar a média para baixo.');

    const comPeso = d.dias.filter((x) => x.peso);
    const gkg = comPeso.length ? media(comPeso.map((x) => x.t.proteina_g / x.peso)) : null;
    const metaP = d.dias.filter((x) => x.meta.proteina); const okP = metaP.filter((x) => x.t.proteina_g >= x.meta.proteina).length;
    const okF = d.dias.filter((x) => x.t.fibra_g >= x.meta.fibra).length;
    const energiaMacros = prot * 4 + carb * 4 + gord * 9;
    const sitFaixa = (v, a, b) => (v >= a && v <= b ? 'excelente' : 'bom');
    const linhas = [
      ['Calorias', num(kcal) + ' kcal', '—', ''],
      ['Proteína', num(prot) + ' g' + (gkg ? ' (' + num(gkg, 1) + ' g/kg)' : ''), metaP.length ? num(metaP[0].meta.gkg, 1) + ' g/kg ' + P.ref('morton') : '—', metaP.length ? { sit: okP / metaP.length >= 0.8 ? 'excelente' : okP / metaP.length >= 0.5 ? 'bom' : 'ruim', txt: okP + ' de ' + metaP.length + ' dias' } : ''],
      ['Fibra', num(fib) + ' g', num(d.dias[d.dias.length - 1].meta.fibra) + ' g ' + P.ref('iom'), { sit: okF / d.dias.length >= 0.8 ? 'excelente' : okF / d.dias.length >= 0.5 ? 'bom' : 'ruim', txt: okF + ' de ' + d.dias.length + ' dias' }],
    ];
    if (energiaMacros > 0) {
      const pc = carb * 4 / energiaMacros, pg = gord * 9 / energiaMacros, pp = prot * 4 / energiaMacros;
      linhas.push(['Carboidratos', num(carb) + ' g · ' + pct(pc), '45 a 65% ' + P.ref('iom'), { sit: sitFaixa(pc, 0.45, 0.65), txt: pc >= 0.45 && pc <= 0.65 ? 'Na faixa' : pc < 0.45 ? 'Abaixo' : 'Acima' }]);
      linhas.push(['Gorduras', num(gord) + ' g · ' + pct(pg), '20 a 35% ' + P.ref('iom'), { sit: sitFaixa(pg, 0.2, 0.35), txt: pg >= 0.2 && pg <= 0.35 ? 'Na faixa' : pg < 0.2 ? 'Abaixo' : 'Acima' }]);
      linhas.push(['Proteína (% kcal)', pct(pp), '10 a 35% ' + P.ref('iom'), { sit: sitFaixa(pp, 0.1, 0.35), txt: pp >= 0.1 && pp <= 0.35 ? 'Na faixa' : pp < 0.1 ? 'Abaixo' : 'Acima' }]);
    }
    if (kcal > 0) { const pa = acAdd * 4 / kcal; linhas.push(['Açúcar adicionado', num(acAdd) + ' g · ' + pct(pa), 'menos de 10% ' + P.ref('acucar'), { sit: pa < 0.05 ? 'excelente' : pa < 0.1 ? 'bom' : 'ruim', txt: pa < 0.05 ? 'Abaixo de 5%' : pa < 0.1 ? 'Abaixo de 10%' : 'Acima de 10%' }]); }
    P.tabela([{ t: 'Média por dia', w: 34 }, { t: 'Você', w: 40, alinha: 'd' }, { t: 'Referência', w: 36, alinha: 'd' }, { t: 'Situação', w: 32 }], linhas);
    P.par('Proteína: a meta-análise de Morton e colegas viu ganho de massa muscular até cerca de 1,6 g/kg por dia ' + P.ref('morton') + '. Faixas de carboidrato, gordura e proteína (% das calorias) e fibra: Institute of Medicine ' + P.ref('iom') + '. Açúcar adicionado: a OMS recomenda menos de 10% das calorias e sugere menos de 5% ' + P.ref('acucar') + '.', { cor: COR.suave, tam: 8.5 });

    // proteína por refeição
    const refsKg = d.refeicoes.filter((x) => x.gkg !== null);
    if (refsKg.length) {
      const boas = refsKg.filter((x) => x.gkg >= 0.4).length;
      P.sub('Proteína por refeição');
      P.par(boas + ' de ' + refsKg.length + ' refeições (' + pct(boas / refsKg.length) + ') tiveram 0,4 g/kg de proteína ou mais; média de ' + num(refsKg.length / d.dias.length, 1) + ' refeições por dia. Schoenfeld e Aragon sugerem cerca de 0,4 g/kg em pelo menos 4 refeições para aproveitar melhor a proteína no ganho muscular ' + P.ref('aragon') + '.');
    }

    // proteína diária
    if (metaP.length > 1) {
      P.sub('Proteína por dia');
      P.colunas({ valores: d.dias.map((x) => x.t.proteina_g), rotulos: d.dias.map((x) => curta(x.dia)), cada: Math.ceil(d.dias.length / 12),
        cores: d.dias.map((x) => (!x.meta.proteina ? COR.verde : x.t.proteina_g >= x.meta.proteina ? SIT.excelente.cor : x.t.proteina_g >= x.meta.proteina * 0.8 ? SIT.bom.cor : SIT.ruim.cor)),
        refs: [{ v: metaP[metaP.length - 1].meta.proteina }], h: 36 });
      P.legenda([[SIT.excelente.cor, 'Bateu a meta'], [SIT.bom.cor, '80% ou mais'], [SIT.ruim.cor, 'Menos de 80%'], [COR.tinta, 'Meta atual (g)', true]]);
    }

    // saldo calórico
    const comSaldo = d.dias.filter((x) => x.saldo !== null);
    if (comSaldo.length) {
      const s = media(comSaldo.map((x) => x.saldo)); const g = media(comSaldo.map((x) => x.meta.gasto));
      P.sub('Calorias: consumo × gasto estimado');
      P.par('Nos ' + comSaldo.length + ' dias com refeições e perfil completo, você comeu em média ' + num(media(comSaldo.map((x) => x.t.kcal))) + ' kcal para um gasto estimado de ' + num(g) + ' kcal: ' +
        (s < -100 ? 'déficit' : s > 100 ? 'superávit' : 'equilíbrio') + ' médio de ' + sinal(s) + ' kcal por dia' + (r.corpo.fim && r.corpo.fim.objetivo ? ' (objetivo: ' + r.corpo.fim.objetivo + ').' : '.'));
      P.par('Gasto = taxa metabólica basal de Mifflin-St Jeor ' + P.ref('mifflin') + ' × 1,2 + calorias ativas dos treinos registrados. É uma estimativa: a fórmula erra para mais ou para menos de pessoa para pessoa, e refeições esquecidas fazem o consumo parecer menor. Compare com a tendência do peso.', { cor: COR.suave, tam: 8.5 });
    }
  }

  function secaoSup(P, r) {
    const s = r.sup; if (!s.lista.length) { if (s.ativo) { P.titulo('Suplementação'); P.par('Nenhuma dose registrada no período.', { cor: COR.suave }); } return; }
    P.titulo('Suplementação', 'Em quantos dias do período cada suplemento foi registrado.');
    P.tabela([{ t: 'Suplemento', w: 60 }, { t: 'Dias', w: 22, alinha: 'd' }, { t: 'Regularidade', w: 30 }, { t: 'Unidades', w: 20, alinha: 'd' }, { t: 'Total (mg)', w: 24, alinha: 'd' }],
      s.lista.map((x) => { const p = x.nDias / r.nDias; return [x.nome, x.nDias + ' de ' + r.nDias, { sit: p >= 0.8 ? 'excelente' : p >= 0.5 ? 'bom' : 'ruim', txt: pct(p) }, num(x.unidades, x.unidades % 1 ? 1 : 0), x.mg ? num(x.mg) : '—']; }));
  }

  function secaoRefs(P) {
    if (!P.refs.length) return;
    P.titulo('Referências');
    P.refs.forEach((k, i) => P.par('[' + (i + 1) + '] ' + REFS[k], { tam: 8, cor: COR.suave, depois: 1 }));
    P.y += 3;
    P.par('Este relatório é informativo e foi gerado a partir dos registros feitos no app. Não substitui a avaliação de um profissional de educação física, nutricionista ou médico.', { tam: 8, cor: COR.suave });
  }

  function rodape(P, r) {
    const d = P.doc; const n = d.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      d.setPage(i); P.f(400, 7.5, COR.suave);
      d.setDrawColor(COR.linha); d.setLineWidth(0.2); d.line(MX, A4.h - 11, A4.w - MX, A4.h - 11);
      d.text('G/inga · relatório de ' + dataBR(r.ini) + ' a ' + dataBR(r.fim) + ' · gerado em ' + new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }), MX, A4.h - 7);
      d.text(i + ' de ' + n, A4.w - MX, A4.h - 7, { align: 'right' });
    }
  }

  // ---------- 4. Carregar a biblioteca e a fonte (só na primeira vez) ----------
  let pronto = null;
  function carregarScript(src) {
    return new Promise((ok, erro) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => erro(new Error('não carregou ' + src)); document.head.appendChild(s); });
  }
  async function base64De(url) {
    const r = await fetch(url); if (!r.ok) throw new Error(url);
    const b = new Uint8Array(await r.arrayBuffer()); let s = '';
    for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function preparar() {
    if (!pronto) {
      pronto = Promise.all([
        window.jspdf ? null : carregarScript('vendor/jspdf.umd.min.js'),
        base64De('fonts/jost-400.ttf').catch(() => null), base64De('fonts/jost-500.ttf').catch(() => null),
      ]).then((r) => ({ f400: r[1], f500: r[2] }));
      pronto.catch(() => { pronto = null; });
    }
    return pronto;
  }

  async function gerar(ini, fim) {
    const fontes = await preparar();
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
    if (fontes.f400 && fontes.f500) {
      doc.addFileToVFS('Jost-400.ttf', fontes.f400); doc.addFont('Jost-400.ttf', 'Jost', 'normal');
      doc.addFileToVFS('Jost-500.ttf', fontes.f500); doc.addFont('Jost-500.ttf', 'Jost', 'bold');
    }
    doc.setProperties({ title: 'G/inga - relatório ' + dataBR(ini) + ' a ' + dataBR(fim), creator: 'G/inga by G./LAB' });
    const r = coletar(ini, fim);
    const P = new Pdf(doc);
    capa(P, r);
    secaoResumo(P, r);
    secaoCorpo(P, r);
    secaoTreino(P, r);
    secaoForca(P, r);
    secaoAgua(P, r);
    secaoDieta(P, r);
    secaoSup(P, r);
    secaoRefs(P);
    rodape(P, r);
    return doc.output('blob');
  }
  const nomeArquivo = (ini, fim) => 'ginga-relatorio-' + ini + '-a-' + fim + '.pdf';

  // ---------- 5. Tela: escolher o período e o que fazer com o PDF ----------
  function periodos() {
    const h = hoje(); const d = new Date(h + 'T12:00:00');
    const iniMes = iso(new Date(d.getFullYear(), d.getMonth(), 1));
    const iniMesPass = iso(new Date(d.getFullYear(), d.getMonth() - 1, 1)); const fimMesPass = iso(new Date(d.getFullYear(), d.getMonth(), 0));
    return [
      ['Últimos 7 dias', somaDias(h, -6), h], ['Últimos 30 dias', somaDias(h, -29), h], ['Últimos 90 dias', somaDias(h, -89), h],
      ['Este mês', iniMes, h], ['Mês passado', iniMesPass, fimMesPass], ['Escolher datas', null, null],
    ];
  }
  function abrir() {
    const G = window.GINGA; if (!G) return;
    let escolha = 1; let ini = periodos()[1][1], fim = periodos()[1][2];
    preparar(); // já começa a baixar a biblioteca enquanto a pessoa escolhe
    G.abrirFolha('Relatório em PDF', (c) => {
      const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; };
      c.appendChild(el('div', 'muted pequeno', 'Escolha o período. O PDF é montado aqui no aparelho, com gráficos e análises baseadas em estudos (as fontes vão no fim do arquivo).'));
      const chips = el('div', 'escolhas espaco-cima'); c.appendChild(chips);
      const datas = el('div', 'formulario espaco-cima escondido');
      const dois = el('div', 'rel-datas'); datas.appendChild(dois);
      const lIni = el('label', '', 'De'); const iIni = el('input'); iIni.type = 'date'; lIni.appendChild(iIni);
      const lFim = el('label', '', 'Até'); const iFim = el('input'); iFim.type = 'date'; lFim.appendChild(iFim);
      dois.appendChild(lIni); dois.appendChild(lFim); c.appendChild(datas);
      const resumo = el('div', 'muted pequeno espaco-cima'); c.appendChild(resumo);
      const botoes = el('div', 'form-botoes espaco-cima'); c.appendChild(botoes);
      const bGerar = el('button', 'primario', 'Gerar PDF'); bGerar.type = 'button'; botoes.appendChild(bGerar);
      let bDrive = null;
      if (G.ehGoogle()) { bDrive = el('button', 'cinza', 'Salvar no Drive'); bDrive.type = 'button'; botoes.appendChild(bDrive); }
      const nota = el('div', 'muted pequeno legenda', G.ehGoogle() ? '"Gerar PDF" abre a tela de compartilhar (salvar em Arquivos, mandar por WhatsApp, e-mail…). "Salvar no Drive" guarda uma cópia no seu Google Drive.' : '"Gerar PDF" abre a tela de compartilhar: salvar em Arquivos, mandar por WhatsApp, e-mail…');
      c.appendChild(nota);

      function atualizar() {
        chips.innerHTML = '';
        periodos().forEach((p, i) => { const b = el('button', '', p[0]); b.type = 'button'; b.setAttribute('aria-pressed', String(i === escolha)); b.onclick = () => { escolha = i; if (p[1]) { ini = p[1]; fim = p[2]; } else { iIni.value = ini; iFim.value = fim; } atualizar(); }; chips.appendChild(b); });
        datas.classList.toggle('escondido', periodos()[escolha][1] !== null);
        const ok = ini && fim && ini <= fim && fim <= hoje();
        const n = ok ? entre(ini, fim).length : 0;
        resumo.textContent = ok ? dataBR(ini) + ' a ' + dataBR(fim) + ' · ' + n + (n === 1 ? ' dia' : ' dias') : 'Escolha datas válidas (até hoje).';
        bGerar.disabled = !ok || n > 400; if (bDrive) bDrive.disabled = bGerar.disabled;
        if (n > 400) resumo.textContent = 'Escolha no máximo 400 dias.';
      }
      iIni.onchange = () => { ini = iIni.value; atualizar(); };
      iFim.onchange = () => { fim = iFim.value; atualizar(); };
      atualizar();

      async function fazer(acao, botao) {
        const txt = botao.textContent; botao.disabled = true; botao.textContent = 'Gerando…';
        try {
          const blob = await gerar(ini, fim);
          const nome = nomeArquivo(ini, fim);
          if (acao === 'drive') {
            botao.textContent = 'Enviando…';
            await G.salvarNoDrive(blob, nome);
            G.avisar('PDF salvo no seu Google Drive'); G.fecharFolha();
          } else if (await compartilhar(blob, nome)) G.fecharFolha();
        } catch (e) {
          console.error(e);
          G.avisar(e && e.status === 401 ? 'Seu acesso ao Google expirou. Toque em Sincronizar e tente de novo.' : !navigator.onLine && !window.jspdf ? 'Conecte à internet na primeira vez para gerar o PDF.' : acao === 'drive' ? 'Não consegui salvar no Drive agora.' : 'Não consegui gerar o PDF.');
        } finally { botao.textContent = txt; botao.disabled = false; }
      }
      bGerar.onclick = () => fazer('compartilhar', bGerar);
      if (bDrive) bDrive.onclick = () => fazer('drive', bDrive);
    });
  }
  async function compartilhar(blob, nome) {
    const arq = new File([blob], nome, { type: 'application/pdf' });
    if (navigator.canShare && navigator.canShare({ files: [arq] })) {
      try { await navigator.share({ files: [arq], title: 'Relatório G/inga' }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(arq); a.download = nome; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
    return true;
  }

  const botao = document.getElementById('btn-relatorio-pdf');
  if (botao) botao.onclick = abrir;
  window.GingaRelatorio = { abrir, gerar, coletar };
})();
