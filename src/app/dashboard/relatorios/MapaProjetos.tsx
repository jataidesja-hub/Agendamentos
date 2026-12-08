"use client";

import React, { useEffect, useState, useMemo } from 'react';
import { supabase } from '@/lib/supabase';
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FunnelIcon,
  TruckIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  MinusIcon,
  EnvelopeIcon
} from '@heroicons/react/24/outline';
import { dataCache } from '@/lib/cache';
import toast from 'react-hot-toast';
import RelatorioPDFButton from './RelatorioPDFButton';
import RelatorioExcelButton from './RelatorioExcelButton';
import DashboardAnalitico from './DashboardAnalitico';

const RelatorioProjetos = () => {
    const [abastecimentos, setAbastecimentos] = useState<any[]>([]);
    const [veiculosAtivos, setVeiculosAtivos] = useState<Set<string>>(new Set());
    const [orcamentos, setOrcamentos] = useState<Record<string, { valor_locacao: number; valor_combustivel: number; projeto_pai: string | null }>>({});
    const [loading, setLoading] = useState(true);
    const [selectedMonth, setSelectedMonth] = useState('');
    const [expandedProject, setExpandedProject] = useState<string | null>(null);
    const [expandedVehicle, setExpandedVehicle] = useState<string | null>(null);
    const [selectedProjects, setSelectedProjects] = useState<Set<string>>(new Set());
    const [projetosPermitidos, setProjetosPermitidos] = useState<string[] | null>(null);
    const [isMaster, setIsMaster] = useState(false);
    // limites cartao por placa
    const [limitesCartao, setLimitesCartao] = useState<Record<string, number>>({});
    // Modal orcamento
    const [showEditOrcamento, setShowEditOrcamento] = useState<string | null>(null);

    const toggleProject = (proj: string) => {
      setSelectedProjects(prev => {
        const next = new Set(prev);
        next.has(proj) ? next.delete(proj) : next.add(proj);
        return next;
      });
    };

    const handleGerarEmail = () => {
      if (selectedProjects.size === 0) {
        toast.error("Selecione ao menos um projeto.");
        return;
      }
      const projetosList = Array.from(selectedProjects).join(", ");
      const mesAno = new Date(selectedMonth + "-02").toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
      const mesCapital = mesAno.charAt(0).toUpperCase() + mesAno.slice(1);

      const body = `Boa tarde,

@Wildislane Costa.

Segue protocolo para análise e aprovação.

Por favor Projetos: ${projetosList}, incluir custo na planilha orçamentária do projeto para ${mesCapital}.

Fluxo de Aprovação: ADM → Gerente → Financeiro → Supervisor ADM → Rodrigo Faria → Financeiro → Pagamento Rio de Janeiro.`;

      const subject = encodeURIComponent(`PROTOCOLO PARA ANÁLISE E APROVAÇÃO - ${mesCapital.toUpperCase()}`);
      window.location.href = `mailto:?subject=${subject}&body=${encodeURIComponent(body)}`;
      toast.success("Gerando e-mail...");
    };

    useEffect(() => {
      fetchPerfil();
      fetchDadosCompletos();
      fetchOrcamentos();
      fetchLimitesCartao();
    }, []);

    const fetchPerfil = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data } = await supabase
        .from('perfis_acesso')
        .select('master, projetos_acesso')
        .eq('email', session.user.email)
        .single();
      if (data?.master) {
        setIsMaster(true);
      } else if (data) {
        setProjetosPermitidos(data.projetos_acesso || []);
      }
    };

    const fetchOrcamentos = async () => {
      const { data } = await supabase.from('orcamento_projetos').select('*');
      if (data) {
        const map: Record<string, { valor_locacao: number; valor_combustivel: number; projeto_pai: string | null }> = {};
        data.forEach((r: any) => { 
          map[String(r.projeto).toUpperCase()] = { 
            valor_locacao: Number(r.valor_locacao) || 0, 
            valor_combustivel: Number(r.valor_combustivel) || 0,
            projeto_pai: r.projeto_pai ? String(r.projeto_pai).toUpperCase() : null
          }; 
        });
        setOrcamentos(map);
      }
    };

    const fetchLimitesCartao = async () => {
      const { data } = await supabase.from('frota_veiculos').select('placa, limite_cartao').not('limite_cartao', 'is', null).gt('limite_cartao', 0);
      if (data) {
        const map: Record<string, number> = {};
        data.forEach((r: any) => { map[String(r.placa).toUpperCase()] = Number(r.limite_cartao) || 0; });
        setLimitesCartao(map);
      }
    };

    const fetchDadosCompletos = async () => {
      // Tenta carregar do cache RAM (Instantâneo e sem limite de cota)
      if (dataCache.abastecimentos && dataCache.veiculosAtivos) {
        setAbastecimentos(dataCache.abastecimentos);
        setVeiculosAtivos(dataCache.veiculosAtivos);
        
        // Define o mês mais recente disponível como padrão se necessário
        if (dataCache.abastecimentos.length > 0 && !selectedMonth) {
          const latestMonth = String(dataCache.abastecimentos[0].data_transacao).slice(0, 7);
          setSelectedMonth(latestMonth);
        }
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const normalize = (p: string) => p?.toString().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim() || "";

        // 1. Busca todos os veículos (ativos e desmobilizados) para vincular placa -> projeto
        let { data: frota, error: errFrota } = await supabase
          .from('frota_veiculos')
          .select('placa, projeto, status, email_gerente, email_administrativo, modelo');
        
        // Fallback: Se der erro (provavelmente colunas de e-mail não existem ainda no banco)
        if (errFrota) {
          console.warn("Colunas de e-mail não encontradas, tentando fallback para dados básicos.");
          const resFallback = await supabase
            .from('frota_veiculos')
            .select('placa, projeto, status, modelo');
          frota = resFallback.data as typeof frota;
          errFrota = resFallback.error;
        }
        
        if (!errFrota && frota) {
          const setAtivos = new Set<string>();
          const placaToProject = new Map<string, string>();
          const placaToGerente = new Map<string, string>();
          const placaToAdmin = new Map<string, string>();
          const placaToModel = new Map<string, string>();
          
          frota.forEach((v: any) => {
            const norm = normalize(v.placa);
            const isAtivo = String(v.status || '').toLowerCase() === 'ativo';
            if (isAtivo) setAtivos.add(norm);
            if (v.projeto && (isAtivo || !placaToProject.has(norm))) placaToProject.set(norm, v.projeto);
            if (v.email_gerente && (isAtivo || !placaToGerente.has(norm))) placaToGerente.set(norm, v.email_gerente);
            if (v.email_administrativo && (isAtivo || !placaToAdmin.has(norm))) placaToAdmin.set(norm, v.email_administrativo);
            if (v.modelo && (isAtivo || !placaToModel.has(norm))) placaToModel.set(norm, v.modelo);
          });

          setVeiculosAtivos(setAtivos);
          dataCache.veiculosAtivos = setAtivos;
          // @ts-ignore
          dataCache.placaToProject = placaToProject;
          // @ts-ignore
          dataCache.placaToGerente = placaToGerente;
          // @ts-ignore
          dataCache.placaToAdmin = placaToAdmin;
          // @ts-ignore
          dataCache.placaToModel = placaToModel;
        }

        // 2. Busca exaustiva de todos os abastecimentos
        let allAbastecimentos: any[] = [];
        let hasMore = true;
        let from = 0;
        let to = 999;

        while (hasMore) {
          const { data, error } = await supabase
            .from('abastecimentos')
            .select('*')
            .order('data_transacao', { ascending: false })
            .range(from, to);

          if (error) throw error;
          
          if (!data || data.length === 0) {
            hasMore = false;
          } else {
            const filteredData = data.filter((a: any) => !String(a.tipo_combustivel || '').toUpperCase().includes("ARLA"));
            allAbastecimentos = [...allAbastecimentos, ...filteredData];
            if (data.length < 1000) {
              hasMore = false;
            } else {
              from += 1000;
              to += 1000;
            }
          }
          if (allAbastecimentos.length > 100000) break;
        }

        setAbastecimentos(allAbastecimentos);
        dataCache.abastecimentos = allAbastecimentos;

        if (allAbastecimentos.length > 0) {
          const latestMonth = String(allAbastecimentos[0].data_transacao).slice(0, 7);
          setSelectedMonth(latestMonth);
        }
      } catch (err) {
        console.error("Erro nos relatórios complexos:", err);
      } finally {
        setLoading(false);
      }
    };

    const availableMonths = useMemo(() => {
      const monthsSet = new Set<string>();
      abastecimentos.forEach((a: any) => {
        if (a.data_transacao) {
          const dateStr = String(a.data_transacao);
          if (dateStr.includes('-')) {
             monthsSet.add(dateStr.slice(0, 7));
          }
        }
      });
      return Array.from(monthsSet).sort().reverse();
    }, [abastecimentos]);

    // Aplica o filtro de Mês
    const filteredData = useMemo(() => {
      return abastecimentos.filter((a: any) => {
        if (!a.data_transacao || !selectedMonth) return false;
        
        // Filtro de Mês
        const itemMonth = String(a.data_transacao).slice(0, 7);
        if (itemMonth !== selectedMonth) return false;

        return true; // Exibe tudo do mês, independente de estar na frota ativa
      });
    }, [abastecimentos, selectedMonth]);

    const groupedData = useMemo(() => {
      const groups: any = {};
      const normalize = (p: string) => p?.toString().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim() || "";
      // @ts-ignore
      const placaToProject = dataCache.placaToProject || new Map();
      // @ts-ignore
      const placaToModel = dataCache.placaToModel || new Map();

      filteredData.forEach((a: any) => {
        const normPlaca = normalize(a.placa);
        const projName = String(a.projeto || placaToProject.get(normPlaca) || "SEM PROJETO").toUpperCase();
        const modelo = String(a.modelo_veiculo || placaToModel.get(normPlaca) || "");
        
        if (!groups[projName]) {
          groups[projName] = { vehicles: {}, totalLiters: 0, totalValue: 0 };
        }
        
        const placa = a.placa || "N/A";
        const isAtivo = veiculosAtivos.has(normPlaca);
        if (!groups[projName].vehicles[placa]) {
          groups[projName].vehicles[placa] = { items: [], liters: 0, value: 0, km: 0, modelo, isAtivo };
        }

        const km = Number(a.km_rodados_horas || a.km_rodados) || 0;

        groups[projName].vehicles[placa].items.push(a);
        groups[projName].vehicles[placa].liters += (Number(a.litros) || 0);
        groups[projName].vehicles[placa].value += (Number(a.valor_emissao) || 0);
        groups[projName].vehicles[placa].km += km;
        
        groups[projName].totalLiters += (Number(a.litros) || 0);
        groups[projName].totalValue += (Number(a.valor_emissao) || 0);
      });
      return groups;
    }, [filteredData, veiculosAtivos]);

    const projectHistoricalAverages = useMemo(() => {
      const totals: Record<string, { total: number, months: Set<string> }> = {};
      const normalize = (p: string) => p?.toString().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim() || "";
      // @ts-ignore
      const placaToProject = dataCache.placaToProject || new Map();
      
      // Mês atual no formato YYYY-MM para ignorar meses que ainda não acabaram
      const currentMonth = new Date().toISOString().slice(0, 7);

      abastecimentos.forEach((a: any) => {
        if (!a.data_transacao) return;
        const month = String(a.data_transacao).slice(0, 7);
        // Filtra apenas meses estritamente anteriores ao mês atual
        if (month >= currentMonth) return;
        
        const normPlaca = normalize(a.placa);
        const projName = String(a.projeto || placaToProject.get(normPlaca) || "SEM PROJETO").toUpperCase();
        
        if (!totals[projName]) {
          totals[projName] = { total: 0, months: new Set() };
        }
        
        totals[projName].total += (Number(a.valor_emissao) || 0);
        totals[projName].months.add(month);
      });

      const averages: Record<string, number> = {};
      for (const proj in totals) {
        const numMonths = totals[proj].months.size;
        averages[proj] = numMonths > 0 ? totals[proj].total / numMonths : 0;
      }
      return averages;
    }, [abastecimentos]);

    const vehicleHistoricalKmL = useMemo(() => {
      const totals: Record<string, { km: number, liters: number }> = {};
      const normalize = (p: string) => p?.toString().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim() || "";
      const currentMonth = new Date().toISOString().slice(0, 7);

      abastecimentos.forEach((a: any) => {
        if (!a.data_transacao) return;
        const month = String(a.data_transacao).slice(0, 7);
        // Filtra apenas meses anteriores
        if (month >= currentMonth) return;
        
        const normPlaca = normalize(a.placa);
        if (!normPlaca) return;
        
        if (!totals[normPlaca]) {
          totals[normPlaca] = { km: 0, liters: 0 };
        }
        
        const km = Number(a.km_rodados_horas || a.km_rodados) || 0;
        totals[normPlaca].km += km;
        totals[normPlaca].liters += (Number(a.litros) || 0);
      });

      const averages: Record<string, number> = {};
      for (const placa in totals) {
        averages[placa] = totals[placa].liters > 0 ? totals[placa].km / totals[placa].liters : 0;
      }
      return averages;
    }, [abastecimentos]);

    const economiaData = useMemo(() => {
      if (!filteredData.length) return { porProjeto: {}, geral: { economizado: 0, totalLitros: 0, precoMedio: 0 }, mediasTipo: [], mediasRegiao: [] };

      const totalValor = filteredData.reduce((s: number, a: any) => s + (Number(a.valor_emissao) || 0), 0);
      const totalLitros = filteredData.reduce((s: number, a: any) => s + (Number(a.litros) || 0), 0);
      const precoMedio = totalLitros > 0 ? totalValor / totalLitros : 0;

      const normalize = (p: string) => p?.toString().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim() || '';
      // @ts-ignore
      const placaToProject = dataCache.placaToProject || new Map();

      const porProjeto: Record<string, { economizado: number, litros: number }> = {};
      const precoPorTipo: Record<string, { valor: number, litros: number }> = {};
      const precoPorRegiao: Record<string, { valor: number, litros: number }> = {};

      const mapUFtoRegiao = (uf: string) => {
        const SUL = ['PR', 'SC', 'RS'];
        const SUDESTE = ['SP', 'RJ', 'MG', 'ES'];
        const CO = ['MS', 'MT', 'GO', 'DF'];
        const NE = ['BA', 'SE', 'AL', 'PE', 'PB', 'RN', 'CE', 'PI', 'MA'];
        const NORTE = ['AM', 'RR', 'AP', 'PA', 'TO', 'RO', 'AC'];
        if (SUL.includes(uf)) return 'Sul';
        if (SUDESTE.includes(uf)) return 'Sudeste';
        if (CO.includes(uf)) return 'Centro-Oeste';
        if (NE.includes(uf)) return 'Nordeste';
        if (NORTE.includes(uf)) return 'Norte';
        return 'Outros';
      };

      filteredData.forEach((a: any) => {
        const preco = Number(a.valor_litro) || 0;
        const litros = Number(a.litros) || 0;
        const valorEmissao = Number(a.valor_emissao) || 0;
        
        if (!preco || !litros) return;
        const saving = (precoMedio - preco) * litros;
        if (saving > 0) {
          const normPlaca = normalize(a.placa);
          const proj = String(a.projeto || placaToProject.get(normPlaca) || 'SEM PROJETO').toUpperCase();
          if (!porProjeto[proj]) porProjeto[proj] = { economizado: 0, litros: 0 };
          porProjeto[proj].economizado += saving;
          porProjeto[proj].litros += litros;
        }

        const tipo = a.tipo_combustivel ? String(a.tipo_combustivel).toUpperCase() : 'OUTROS';
        if (!precoPorTipo[tipo]) precoPorTipo[tipo] = { valor: 0, litros: 0 };
        precoPorTipo[tipo].valor += valorEmissao;
        precoPorTipo[tipo].litros += litros;

        let uf = String(a.uf || a.estado || '').toUpperCase().trim();
        if (!uf && a.cidade && typeof a.cidade === 'string' && a.cidade.includes('/')) {
          uf = a.cidade.split('/').pop()?.toUpperCase().trim() || '';
        }
        const regiao = mapUFtoRegiao(uf);
        if (!precoPorRegiao[regiao]) precoPorRegiao[regiao] = { valor: 0, litros: 0, tipos: {} };
        precoPorRegiao[regiao].valor += valorEmissao;
        precoPorRegiao[regiao].litros += litros;

        if (!precoPorRegiao[regiao].tipos[tipo]) {
          precoPorRegiao[regiao].tipos[tipo] = { valor: 0, litros: 0 };
        }
        precoPorRegiao[regiao].tipos[tipo].valor += valorEmissao;
        precoPorRegiao[regiao].tipos[tipo].litros += litros;
      });

      const geralEconomizado = Object.values(porProjeto).reduce((s: number, v: any) => s + v.economizado, 0);
      const mediasTipo = Object.entries(precoPorTipo).map(([tipo, v]) => ({ tipo, media: v.litros > 0 ? v.valor/v.litros : 0 })).sort((a,b) => b.media - a.media);
      const mediasRegiao = Object.entries(precoPorRegiao).map(([regiao, v]: any) => ({
        regiao,
        media: v.litros > 0 ? v.valor/v.litros : 0,
        tipos: Object.entries(v.tipos).map(([t, tv]: any) => ({
          tipo: t,
          media: tv.litros > 0 ? tv.valor/tv.litros : 0
        })).sort((a: any, b: any) => b.media - a.media)
      })).filter(r => r.regiao !== 'Outros' || Object.keys(precoPorRegiao).length === 1).sort((a,b) => b.media - a.media);

      return { porProjeto, geral: { economizado: geralEconomizado, totalLitros, precoMedio }, mediasTipo, mediasRegiao };
    }, [filteredData]);

    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center p-20 animate-pulse bg-white/50 backdrop-blur-xl rounded-[3rem]">
          <div className="w-10 h-10 border-4 border-[#0b7336] border-t-transparent rounded-full animate-spin mb-4"></div>
          <p className="text-gray-400 font-black text-xs uppercase tracking-widest text-center">
            Sincronizando Base Histórica Completa...<br/>
            <span className="text-[10px] opacity-60">Filtrando apenas veículos ativos</span>
          </p>
        </div>
      );
    }

    return (
      <div className="space-y-6">
        {/* Cabeçalho de Filtro */}
        <div className="bg-[#1a1c23] p-8 rounded-[3rem] shadow-2xl flex flex-col md:flex-row justify-between items-center gap-6 border border-white/5">
          <div className="text-center md:text-left">
            <h2 className="text-2xl font-black text-white italic tracking-tighter">Relatório Consolidado</h2>
            <p className="text-emerald-500 font-bold text-[10px] uppercase tracking-widest mt-1">Exibindo apenas frota ativa • {veiculosAtivos.size} veículos</p>
          </div>

          <div className="flex items-center gap-3 flex-wrap justify-end">
            <div className="flex items-center px-6 py-4 bg-white/5 rounded-2xl border border-white/10 hover:border-[#0b7336] transition-all cursor-pointer">
              <FunnelIcon className="w-4 h-4 text-emerald-500 mr-3" />
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="bg-transparent text-white font-black text-sm outline-none uppercase tracking-widest"
              >
                {availableMonths.map(m => (
                  <option key={m} value={m} className="bg-[#1a1c23]">
                    {new Date(m + "-02").toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}
                  </option>
                ))}
              </select>
            </div>
            {isMaster && (
              <button
                onClick={handleGerarEmail}
                className={`flex items-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-black transition-all ${
                  selectedProjects.size > 0
                    ? "bg-[#0b7336] hover:bg-[#09602c] text-white shadow-lg shadow-green-500/20"
                    : "bg-white/10 text-white/40 cursor-not-allowed"
                }`}
              >
                <EnvelopeIcon className="w-4 h-4" />
                GERAR E-MAIL {selectedProjects.size > 0 && `(${selectedProjects.size})`}
              </button>
            )}
            <DashboardAnalitico abastecimentos={abastecimentos} availableMonths={availableMonths} />
            <RelatorioExcelButton
              abastecimentos={abastecimentos}
              availableMonths={availableMonths}
              currentMonth={selectedMonth}
              projetosPermitidos={projetosPermitidos}
            />
            <RelatorioPDFButton abastecimentos={abastecimentos} availableMonths={availableMonths} />
          </div>
        </div>

        {/* Cartões do Topo */}
        {economiaData.geral.precoMedio > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* Preço Médio por Região */}
            <div className="bg-gradient-to-br from-emerald-600 to-emerald-700 rounded-[2rem] p-6 text-white shadow-lg shadow-emerald-500/20 flex flex-col">
              <p className="text-[10px] font-black uppercase tracking-widest opacity-70 mb-3">Preço Médio / Região</p>
              <div className="flex-1 space-y-4 overflow-y-auto custom-scrollbar pr-1 max-h-40">
                {economiaData.mediasRegiao.map((mr: any) => (
                  <div key={mr.regiao} className="space-y-1.5">
                    <div className="flex justify-between items-center border-b border-white/10 pb-1">
                      <span className="font-black text-white text-xs">{mr.regiao}</span>
                      <span className="font-bold text-emerald-200 text-xs">{mr.media.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</span>
                    </div>
                    {mr.tipos.map((t: any) => (
                      <div key={t.tipo} className="flex justify-between items-center pl-2">
                        <span className="font-bold opacity-70 text-[10px] truncate max-w-[60%]">{t.tipo}</span>
                        <span className="font-black text-white text-[11px]">{t.media.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</span>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>

            {/* Preço Médio por Combustível */}
            <div className="bg-white rounded-[2rem] p-6 border border-gray-100 shadow-sm flex flex-col">
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Preço Médio / Geral</p>
              <div className="flex-1 space-y-2 overflow-y-auto custom-scrollbar pr-1 max-h-40">
                {economiaData.mediasTipo.map((mt: any) => (
                  <div key={mt.tipo} className="flex justify-between items-center">
                    <span className="font-bold text-gray-500 truncate max-w-[60%] text-xs">{mt.tipo}</span>
                    <span className="font-black text-gray-900 text-xs">{mt.media.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Economia por Projeto */}
            <div className="bg-white rounded-[2rem] p-6 border border-gray-100 shadow-sm flex flex-col">
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Economia por Projeto (Top)</p>
              <div className="space-y-2 flex-1 overflow-y-auto pr-1">
                {Object.entries(economiaData.porProjeto)
                  .sort(([,a]: any, [,b]: any) => b.economizado - a.economizado)
                  .slice(0, 4)
                  .map(([proj, val]: any) => (
                    <div key={proj} className="flex justify-between items-center">
                      <span className="text-[10px] font-bold text-gray-600 truncate max-w-[55%]">{proj}</span>
                      <span className="text-[11px] font-black text-emerald-600">
                        +{val.economizado.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            {/* Top 5 Projetos que mais consomem */}
            <div className="bg-white rounded-[2rem] p-6 border border-gray-100 shadow-sm flex flex-col">
              <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest mb-3">Top 5 Maiores Consumos</p>
              <div className="space-y-2 flex-1 overflow-y-auto pr-1">
                {Object.entries(groupedData)
                  .sort(([,a]: any, [,b]: any) => b.totalValue - a.totalValue)
                  .slice(0, 5)
                  .map(([proj, data]: any) => (
                    <div key={proj} className="flex justify-between items-center">
                      <span className="text-[10px] font-bold text-gray-600 truncate max-w-[55%]">{proj}</span>
                      <span className="text-[11px] font-black text-red-600">
                        {data.totalValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Lista de Projetos */}
        <div className="space-y-4">
          {Object.keys(groupedData).length === 0 ? (
            <div className="bg-white p-20 rounded-[3rem] text-center border-2 border-dashed border-gray-100 flex flex-col items-center">
               <FunnelIcon className="w-12 h-12 text-gray-200 mb-4" />
               <p className="text-gray-400 font-medium text-sm italic">Nenhum abastecimento de veículo ATIVO encontrado para {new Date(selectedMonth + "-02").toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' })}.</p>
            </div>
          ) : (
            Object.keys(groupedData).sort()
            .filter(projName => !projetosPermitidos || projetosPermitidos.some(p => p.toUpperCase() === projName.toUpperCase()))
            .map(projName => (
              <div key={projName} className={`bg-white rounded-[2.5rem] shadow-sm border overflow-hidden transition-all ${selectedProjects.has(projName) ? 'border-[#0b7336] ring-1 ring-[#0b7336]/30' : 'border-gray-100'}`}>
                <div className="w-full px-8 py-6 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                  <div className="flex items-center gap-4 flex-1">
                    <input
                      type="checkbox"
                      checked={selectedProjects.has(projName)}
                      onChange={() => toggleProject(projName)}
                      className="w-5 h-5 rounded accent-[#0b7336] cursor-pointer flex-shrink-0"
                    />
                    <button
                      onClick={() => setExpandedProject(expandedProject === projName ? null : projName)}
                      className="flex items-center gap-4 flex-1 text-left hover:opacity-80 transition-opacity"
                    >
                    <div className="w-12 h-12 bg-gray-900 rounded-2xl flex items-center justify-center shadow-lg flex-shrink-0">
                      <span className="text-white font-black text-xs">{projName.substring(0, 2)}</span>
                    </div>
                    <div>
                      <p className="text-xs font-black text-[#0b7336] uppercase tracking-widest mb-0.5">Projeto</p>
                      <h3 className="text-xl font-black text-gray-900 tracking-tight">{projName}</h3>
                    </div>
                    </button>
                  </div>

                  <div className="flex gap-8 items-center">
                    <div className="text-right hidden sm:block">
                       <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Média Mensal</p>
                       <p className="font-black text-gray-500">
                         {projectHistoricalAverages[projName] 
                           ? projectHistoricalAverages[projName].toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) 
                           : '---'}
                       </p>
                    </div>
                    <div className="text-right">
                       <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Ativos</p>
                       <p className="font-black text-gray-900">{Object.keys(groupedData[projName].vehicles).length}</p>
                    </div>
                    <div className="text-right">
                       <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Investimento</p>
                       <p className="font-black text-emerald-600">{groupedData[projName].totalValue.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</p>
                    </div>
                    {isMaster && (
                      <button onClick={(e) => { e.stopPropagation(); setShowEditOrcamento(projName); }} className="text-xs font-bold text-blue-600 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-lg transition-all">
                        Editar Orçamento
                      </button>
                    )}
                    {expandedProject === projName ? <ChevronUpIcon className="w-5 h-5 text-gray-400" /> : <ChevronDownIcon className="w-5 h-5 text-gray-400" />}
                  </div>
                </div>

                {/* ── Barras de Orçamento do Projeto ── */}
                {/* ── Barras de Orçamento do Projeto ── */}
                {(() => {
                  const orc = orcamentos[projName.toUpperCase()];
                  if (!orc || (orc.valor_combustivel <= 0 && orc.valor_locacao <= 0 && !orc.projeto_pai)) return null;

                  // Se está vinculado a outro, mostra apenas o link
                  if (orc.projeto_pai && orcamentos[orc.projeto_pai]) {
                    return (
                      <div className="px-8 py-3 bg-blue-50/50 border-t border-gray-100 text-center">
                        <span className="text-[10px] font-black text-blue-600 uppercase tracking-widest">
                          🔗 Orçamento vinculado ao projeto {orc.projeto_pai}
                        </span>
                      </div>
                    );
                  }

                  // Se é projeto principal, soma seus gastos + gastos dos filhos
                  let gastoMes = groupedData[projName]?.totalValue || 0;
                  const filhos = Object.keys(orcamentos).filter(k => orcamentos[k].projeto_pai === projName.toUpperCase());
                  filhos.forEach(filho => { gastoMes += groupedData[filho]?.totalValue || 0; });

                  const limCombust = orc.valor_combustivel;
                  const limLocacao = orc.valor_locacao;
                  const limTotal = limCombust + limLocacao;
                  const pctCombust = limCombust > 0 ? Math.min((gastoMes / limCombust) * 100, 100) : -1;
                  
                  // Projeção
                  const hoje = new Date();
                  const mesSelecionado = new Date(selectedMonth + "-02");
                  let projecaoText = "";
                  let projecaoEstourada = false;
                  
                  if (hoje.getFullYear() === mesSelecionado.getFullYear() && hoje.getMonth() === mesSelecionado.getMonth()) {
                    const diasNoMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
                    const diasPassados = Math.max(hoje.getDate(), 1);
                    const projecao = (gastoMes / diasPassados) * diasNoMes;
                    projecaoText = `Projeção final do mês: ${projecao.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}`;
                    projecaoEstourada = projecao > limCombust;
                  }

                  const barColor = (pct: number) => pct >= 100 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-500';
                  const txtColor = (pct: number) => pct >= 100 ? 'text-red-600' : pct >= 70 ? 'text-amber-600' : 'text-emerald-600';

                  return (
                    <div className="px-8 pb-5 bg-gray-50/50 border-t border-gray-100">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4">
                        {limCombust > 0 && (
                          <div>
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                                🔥 Orç. Combustível {filhos.length > 0 && <span className="text-blue-500 ml-1">({filhos.length} vinculados)</span>}
                              </span>
                              <span className={`text-[10px] font-black ${txtColor(pctCombust)}`}>
                                {gastoMes.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})} / {limCombust.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}
                              </span>
                            </div>
                            <div className="w-full bg-gray-200 rounded-full h-2">
                              <div className={`${barColor(pctCombust)} h-2 rounded-full transition-all`} style={{width:`${Math.max(pctCombust,0)}%`}} />
                            </div>
                            <div className="flex justify-between mt-1">
                              <span className={`text-[9px] font-bold ${projecaoEstourada ? 'text-red-500 animate-pulse' : 'text-gray-400'}`}>{projecaoText}</span>
                              <span className={`text-[10px] font-bold ${txtColor(pctCombust)}`}>
                                {pctCombust >= 100 ? '🔴 Estourado' : pctCombust >= 70 ? `🟡 ${pctCombust.toFixed(0)}% usado` : `🟢 ${pctCombust.toFixed(0)}% usado`}
                              </span>
                            </div>
                          </div>
                        )}
                        {limLocacao > 0 && (
                          <div>
                            <div className="flex justify-between items-center mb-1">
                              <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">🚗 Orç. Locação</span>
                              <span className="text-[10px] font-bold text-gray-500">
                                Limite: {limLocacao.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}
                              </span>
                            </div>
                            <div className="w-full bg-gray-200 rounded-full h-2">
                              <div className="bg-blue-400 h-2 rounded-full" style={{width:`${Math.min((gastoMes/limLocacao)*100,100)}%`}} />
                            </div>
                            <p className="text-[10px] font-bold mt-0.5 text-right text-blue-500">
                              Total orç.: {limTotal.toLocaleString('pt-BR',{style:'currency',currency:'BRL'})}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}


                {expandedProject === projName && (
                  <div className="px-8 pb-8 space-y-3 bg-gray-50/30">
                    <div className="h-px bg-gray-100 w-full mb-6" />
                    {Object.keys(groupedData[projName].vehicles)
                      .sort((a, b) => Number(groupedData[projName].vehicles[b].isAtivo) - Number(groupedData[projName].vehicles[a].isAtivo) || a.localeCompare(b))
                      .map(placa => {
                      const vData = groupedData[projName].vehicles[placa];
                      const isDesmob = !vData.isAtivo;
                      return (
                      <div key={placa} className={`rounded-2xl border shadow-sm overflow-hidden transition-all ${isDesmob ? 'bg-gray-100/90 border-gray-200 opacity-75' : 'bg-white border-gray-100'}`}>
                        <button 
                          onClick={() => setExpandedVehicle(expandedVehicle === placa ? null : placa)}
                          className={`w-full px-6 py-4 flex justify-between items-center transition-colors ${isDesmob ? 'hover:bg-gray-200/60' : 'hover:bg-gray-50'}`}
                        >
                          <div className="flex items-center">
                            <TruckIcon className="w-4 h-4 text-gray-400 mr-3" />
                            <span className={`px-3 py-1 rounded-lg font-black text-sm ${isDesmob ? 'bg-gray-200 text-gray-500' : 'bg-gray-100 text-gray-700'}`}>{placa}</span>
                            {isDesmob && (
                              <span className="ml-2 px-2 py-0.5 rounded-full bg-gray-300 text-gray-600 text-[9px] font-black uppercase tracking-widest">
                                Desmobilizado
                              </span>
                            )}
                            {vData.modelo && (
                              <span className="ml-3 text-[10px] font-black text-gray-400 uppercase tracking-widest">{vData.modelo}</span>
                            )}
                            <span className="ml-4 text-xs font-bold text-gray-500 uppercase">{vData.items.length} abastecimentos</span>
                          </div>
                          <div className="flex items-center gap-6">
                             <div className="text-right">
                               <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">Média</p>
                               <p className={`text-sm font-black ${isDesmob ? 'text-gray-500' : 'text-[#0b7336]'}`}>
                                 {(() => {
                                   const isSingle = vData.items.length === 1;
                                   let kml = 0;
                                   if (isSingle && vehicleHistoricalKmL[placa] > 0) {
                                     kml = vehicleHistoricalKmL[placa];
                                   } else if (vData.liters > 0) {
                                     kml = vData.km / vData.liters;
                                   }
                                   return kml > 0 
                                     ? kml.toFixed(2) + ' km/l' + (isSingle && vehicleHistoricalKmL[placa] > 0 ? ' *' : '') 
                                     : '---';
                                 })()}
                               </p>
                             </div>
                             <div className="text-right">
                               <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">KM Rodado</p>
                               <p className={`text-sm font-black ${isDesmob ? 'text-gray-500' : 'text-gray-800'}`}>{vData.km.toLocaleString('pt-BR')} km</p>
                             </div>
                             <div className="text-right">
                               <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">Volume</p>
                               <p className={`text-sm font-black ${isDesmob ? 'text-gray-500' : 'text-gray-800'}`}>{vData.liters.toFixed(2)} L</p>
                             </div>
                             {/* Limite do cartão */}
                             {(() => {
                               const limite = limitesCartao[placa.toUpperCase().replace(/[^A-Z0-9]/g,'').trim()] || limitesCartao[placa.toUpperCase().trim()];
                               const gasto = groupedData[projName].vehicles[placa].value;
                               if (!limite) return null;
                               const pct = Math.min((gasto / limite) * 100, 100);
                               const cor = pct >= 100 ? 'text-red-600' : pct >= 70 ? 'text-amber-600' : 'text-emerald-600';
                               const bg = pct >= 100 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-400' : 'bg-emerald-500';
                               return (
                                 <div className="text-right min-w-[100px]">
                                   <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest leading-none mb-1">Cartão</p>
                                   <div className="w-24 bg-gray-100 rounded-full h-1.5 mb-0.5 ml-auto">
                                     <div className={`${bg} h-1.5 rounded-full`} style={{width:`${Math.max(pct,0)}%`}} />
                                   </div>
                                   <p className={`text-[10px] font-black ${cor}`}>{pct.toFixed(0)}%</p>
                                 </div>
                               );
                             })()}
                             {expandedVehicle === placa ? <ChevronUpIcon className="w-4 h-4 text-gray-400" /> : <ChevronDownIcon className="w-4 h-4 text-gray-400" />}
                          </div>
                        </button>

                        {expandedVehicle === placa && (
                          <div className="px-6 pb-4 overflow-x-auto">
                            <table className="w-full text-left text-[10px]">
                              <thead>
                                <tr className="text-gray-400 uppercase font-black tracking-widest border-b border-gray-100">
                                  <th className="py-3">Data</th>
                                  <th className="py-3">Motorista</th>
                                  <th className="py-3">Posto / Cidade</th>
                                  <th className="py-3">Tipo</th>
                                  <th className="py-3 text-right">Valor/L</th>
                                  <th className="py-3 text-right">Qtd (L)</th>
                                  <th className="py-3 text-right">Custo</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-50">
                                {(() => {
                                  const vehicleItems = groupedData[projName].vehicles[placa].items;
                                  // Agrupa os itens por posto dentro do veículo
                                  const itemsByStation: any = {};
                                  vehicleItems.forEach((item: any) => {
                                    const stName = String(item.estabelecimento || "POSTO DESCONHECIDO").toUpperCase();
                                    if (!itemsByStation[stName]) itemsByStation[stName] = [];
                                    itemsByStation[stName].push(item);
                                  });

                                  return Object.keys(itemsByStation).sort().map((stName) => (
                                    <React.Fragment key={stName}>
                                      {/* Cabeçalho do Posto */}
                                      <tr className="bg-gray-50/50">
                                        <td colSpan={7} className="px-4 py-2">
                                          <div className="flex items-center gap-2">
                                            <div className="w-1.5 h-4 bg-blue-600 rounded-full" />
                                            <span className="text-[10px] font-black text-gray-900 tracking-widest uppercase">{stName}</span>
                                          </div>
                                        </td>
                                      </tr>
                                      
                                      {itemsByStation[stName].map((item: any, subIndex: number, stItems: any[]) => {
                                        const nextItem = stItems[subIndex + 1];
                                        const currPrice = Number(item.valor_litro) || 0;
                                        const prevPrice = nextItem ? (Number(nextItem.valor_litro) || 0) : null;
                                        
                                        let diffPercent = 0;
                                        let status: 'up' | 'down' | 'same' | 'none' = 'none';

                                        if (prevPrice && prevPrice > 0) {
                                          const diff = currPrice - prevPrice;
                                          diffPercent = (diff / prevPrice) * 100;
                                          if (diff > 0.001) status = 'up';
                                          else if (diff < -0.001) status = 'down';
                                          else status = 'same';
                                        }

                                        return (
                                          <tr key={subIndex} className="group hover:bg-gray-50 transition-colors">
                                            <td className="py-2.5 pl-8 font-bold text-gray-400 text-[11px]">{new Date(item.data_transacao + "T12:00:00").toLocaleDateString('pt-BR')}</td>
                                            <td className="py-2.5 font-bold text-gray-700 uppercase text-[10px]">{item.nome_motorista || '---'}</td>
                                            <td className="py-2.5 font-black text-gray-500 uppercase text-[10px]">
                                              <div className="leading-tight">{item.cidade || '---'}</div>
                                            </td>
                                            <td className="py-2.5 text-gray-400 uppercase font-bold text-[9px]">{item.tipo_combustivel}</td>
                                            <td className="py-2.5 text-right tabular-nums">
                                              <div className="flex flex-col items-end">
                                                <span className="font-black text-gray-800">{currPrice.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</span>
                                                {status !== 'none' && (
                                                  <div className={`flex items-center text-[8px] font-black ${
                                                    status === 'up' ? 'text-red-600' : 
                                                    status === 'down' ? 'text-emerald-600' : 'text-gray-900'
                                                  }`}>
                                                    {status === 'up' && <ArrowUpIcon className="w-2 h-2 mr-0.5 stroke-[4px]" />}
                                                    {status === 'down' && <ArrowDownIcon className="w-2 h-2 mr-0.5 stroke-[4px]" />}
                                                    {status === 'same' && <MinusIcon className="w-2 h-2 mr-0.5 stroke-[4px]" />}
                                                    {Math.abs(diffPercent).toFixed(1)}%
                                                  </div>
                                                )}
                                              </div>
                                            </td>
                                            <td className="py-2.5 text-right font-black tabular-nums">{Number(item.litros).toFixed(2)}</td>
                                            <td className="py-2.5 text-right font-black text-emerald-600 tabular-nums">{Number(item.valor_emissao).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</td>
                                          </tr>
                                        );
                                      })}
                                      {/* Espaçador entre postos */}
                                      <tr className="h-4"><td colSpan={7}></td></tr>
                                    </React.Fragment>
                                  ));
                                })()}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
        {/* Modal Editar Orçamento */}
        {showEditOrcamento && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-gray-800 rounded-3xl p-8 w-full max-w-md shadow-2xl animate-in zoom-in-95">
              <h3 className="text-xl font-black text-gray-900 dark:text-white uppercase tracking-widest mb-6">
                Orçamento: {showEditOrcamento}
              </h3>
              <form onSubmit={async (e) => {
                e.preventDefault();
                const fd = new FormData(e.currentTarget);
                const lim = Number(fd.get('valor_combustivel')) || 0;
                const pai = fd.get('projeto_pai') as string || null;
                
                const { error } = await supabase.from('orcamento_projetos').upsert({
                  projeto: showEditOrcamento,
                  valor_combustivel: lim,
                  projeto_pai: pai === "" ? null : pai,
                  updated_at: new Date().toISOString()
                }, { onConflict: 'projeto' });

                if (!error) {
                  toast.success('Orçamento salvo!');
                  fetchOrcamentos();
                  setShowEditOrcamento(null);
                } else {
                  toast.error(error.message);
                }
              }} className="space-y-4">
                <div>
                  <label className="text-xs font-black text-gray-500 uppercase tracking-widest mb-1 block">Orçamento Combustível (R$)</label>
                  <input 
                    type="number" 
                    step="0.01" 
                    name="valor_combustivel"
                    defaultValue={orcamentos[showEditOrcamento]?.valor_combustivel || 0}
                    className="w-full bg-gray-100 dark:bg-gray-900 border-0 rounded-xl px-4 py-3 text-sm font-bold text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]" 
                  />
                </div>
                <div>
                  <label className="text-xs font-black text-gray-500 uppercase tracking-widest mb-1 block">Vincular a outro projeto (Pai)</label>
                  <select 
                    name="projeto_pai"
                    defaultValue={orcamentos[showEditOrcamento]?.projeto_pai || ""}
                    className="w-full bg-gray-100 dark:bg-gray-900 border-0 rounded-xl px-4 py-3 text-sm font-bold text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]"
                  >
                    <option value="">Nenhum (Independente)</option>
                    {Object.keys(groupedData).sort().filter(p => p !== showEditOrcamento).map(p => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                  <p className="text-[10px] text-gray-400 mt-2 leading-relaxed">
                    Se você selecionar um projeto pai, este projeto consumirá do orçamento do pai e seu orçamento individual será ignorado.
                  </p>
                </div>
                <div className="flex gap-3 pt-4">
                  <button type="button" onClick={() => setShowEditOrcamento(null)} className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded-xl py-3 font-bold transition-colors">Cancelar</button>
                  <button type="submit" className="flex-1 bg-[#0b7336] hover:bg-[#09602c] text-white rounded-xl py-3 font-bold transition-colors shadow-lg shadow-green-500/30">Salvar Modificações</button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
};

export default RelatorioProjetos;
