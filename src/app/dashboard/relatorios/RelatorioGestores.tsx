"use client";

import React, { useState, useMemo, useEffect } from 'react';
import { 
  UserGroupIcon, 
  ChevronDownIcon, 
  ChevronUpIcon,
  EnvelopeIcon,
  ExclamationTriangleIcon,
  TruckIcon,
  MapPinIcon,
  CheckCircleIcon,
  ArrowDownIcon
} from '@heroicons/react/24/outline';
import { dataCache } from '@/lib/cache';
import { supabase } from '@/lib/supabase';
import toast from 'react-hot-toast';

const RelatorioGestores = () => {
    const [selectedMonth, setSelectedMonth] = useState('');
    const [expandedGestor, setExpandedGestor] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [abastecimentos, setAbastecimentos] = useState<any[]>(dataCache.abastecimentos || []);
    const [placaToGerente, setPlacaToGerente] = useState<Map<string, string>>(new Map());
    const [placaToAdmin, setPlacaToAdmin] = useState<Map<string, string>>(new Map());

    const normalize = (p: string) => p?.toString().replace(/[^a-zA-Z0-9]/g, '').toUpperCase().trim() || "";

    useEffect(() => {
        const loadData = async () => {
            setLoading(true);
            try {
                // Carrega base de manutenção para mapear emails
                let frota: any[] | null = null;
                try {
                    const res = await supabase
                        .from('manutencao_frota_base')
                        .select('placa, emails_gerente, emails_admin');
                    frota = res.data;
                } catch {
                    // fallback
                }

                const pToGerente = new Map<string, string>();
                const pToAdmin = new Map<string, string>();

                if (frota) {
                    frota.forEach((v: any) => {
                        const norm = normalize(v.placa);
                        if (v.emails_gerente) pToGerente.set(norm, v.emails_gerente.split(',')[0]);
                        if (v.emails_admin) pToAdmin.set(norm, v.emails_admin.split(',')[0]);
                    });
                }

                setPlacaToGerente(pToGerente);
                setPlacaToAdmin(pToAdmin);

                // Carrega Abastecimentos se não estiver no cache
                if (!dataCache.abastecimentos) {
                    const { data: abs } = await supabase
                        .from('abastecimentos')
                        .select('*')
                        .order('data_transacao', { ascending: false });
                    if (abs) {
                        setAbastecimentos(abs);
                        dataCache.abastecimentos = abs;
                    }
                } else {
                    setAbastecimentos(dataCache.abastecimentos);
                }
            } catch (err) {
                console.error(err);
            } finally {
                setLoading(false);
            }
        };
        loadData();
    }, []);

    const availableMonths = useMemo(() => {
      const monthsSet = new Set<string>();
      abastecimentos.forEach((a: any) => {
        if (a.data_transacao) {
          const dateStr = String(a.data_transacao);
          if (dateStr.includes('-')) monthsSet.add(dateStr.slice(0, 7));
        }
      });
      return Array.from(monthsSet).sort().reverse();
    }, [abastecimentos]);

    useEffect(() => {
      if (!selectedMonth && availableMonths.length > 0) {
        setSelectedMonth(availableMonths[0]);
      }
    }, [availableMonths, selectedMonth]);

    const normalizeFuel = (f: string) => {
        const fuel = String(f || "").toUpperCase().trim();
        if (fuel.includes("DIESEL") && fuel.includes("S10")) return "DIESEL S10";
        if (fuel.includes("DIESEL") && fuel.includes("S-10")) return "DIESEL S10";
        if (fuel.includes("ARLA")) return "ARLA 32";
        if (fuel.includes("GASOLINA")) return "GASOLINA";
        return fuel;
    };

    const managersData = useMemo(() => {
      const data: Record<string, { vehicles: Record<string, { placa: string; fuelings: any[] }>; totalSpent: number; alerts: number }> = {};

      // Pré-filtra por mês para performance
      const monthFiltered = abastecimentos.filter((a: any) => {
        if (!a.data_transacao || !selectedMonth) return false;
        return String(a.data_transacao).slice(0, 7) === selectedMonth;
      });

      // Pool apenas do mês selecionado: último preço de cada posto por Cidade|Fuel
      const cityFuelPool: Record<string, any[]> = {};
      const sortedAbs = [...abastecimentos]
          .filter(a => a.data_transacao && String(a.data_transacao).slice(0, 7) === selectedMonth)
          .sort((a, b) => new Date(a.data_transacao).getTime() - new Date(b.data_transacao).getTime());
      sortedAbs.forEach(a => {
          if (!a.data_transacao) return;
          const city = String(a.cidade || a.municipio || "NÃO INFORMADA").toUpperCase().trim();
          const fuel = normalizeFuel(a.tipo_combustivel);
          const post = String(a.estabelecimento || "POSTO").toUpperCase().trim();
          const poolKey = `${city}|${fuel}`;
          const price = Number(a.valor_litro) || 0;
          const date = new Date(a.data_transacao).getTime();
          if (!cityFuelPool[poolKey]) cityFuelPool[poolKey] = [];
          // Remove entrada anterior deste posto e insere a nova (mais recente)
          const idx = cityFuelPool[poolKey].findIndex(p => p.post === post);
          const entry = { price, post, date };
          if (idx >= 0) cityFuelPool[poolKey][idx] = entry;
          else cityFuelPool[poolKey].push(entry);
      });

      monthFiltered.forEach((a: any) => {
        const normPlaca = normalize(a.placa);
        const gestorEmail = placaToGerente.get(normPlaca) || placaToAdmin.get(normPlaca) || "NÃO ATRIBUÍDO";
        
        if (!data[gestorEmail]) {
          data[gestorEmail] = { vehicles: {}, totalSpent: 0, alerts: 0 };
        }

        const city = String(a.cidade || a.municipio || "NÃO INFORMADA").toUpperCase().trim();
        const fuel = normalizeFuel(a.tipo_combustivel);
        const post = String(a.estabelecimento || "POSTO").toUpperCase().trim();
        const price = Number(a.valor_litro) || 0;
        
        if (!data[gestorEmail].vehicles[normPlaca]) {
          data[gestorEmail].vehicles[normPlaca] = { placa: a.placa, fuelings: [] };
        }

        // BUSCA MELHOR PREÇO NA JANELA DE 5 DIAS
        const pool = cityFuelPool[`${city}|${fuel}`] || [];
        let best: any = null;

        pool.forEach(p => {
            // Último preço do posto, dentro de 5 dias e mesma cidade (já garantido pela chave)
            if (p.post !== post && p.price > 0) {
                if (!best || p.price < best.price) {
                    best = p;
                }
            }
        });

        const cheaperExists = !!(best && price > 0 && best.price < (price - 0.05));

        data[gestorEmail].vehicles[normPlaca].fuelings.push({
            city,
            fuel: String(a.tipo_combustivel).toUpperCase(),
            price,
            estabelecimento: post,
            motorista: String(a.nome_motorista || "").trim(),
            date: a.data_transacao,
            bestPrice: best?.price ?? 0,
            bestPost: best?.post ?? "N/A",
            bestDate: best?.date ?? null,
            isExpensive: cheaperExists
        });

        data[gestorEmail].totalSpent += (Number(a.valor_total || a.valor_abastecimento || a.valor_emissao) || 0);
      });

      // Só mostra alerta no ÚLTIMO abastecimento de cada veículo por posto+combustível
      Object.values(data).forEach((gestorData: any) => {
        Object.values(gestorData.vehicles).forEach((vehicle: any) => {
          const groups: Record<string, number[]> = {};
          vehicle.fuelings.forEach((f: any, idx: number) => {
            const key = `${f.estabelecimento}|${f.fuel}`;
            if (!groups[key]) groups[key] = [];
            groups[key].push(idx);
          });
          Object.values(groups).forEach((indices: number[]) => {
            const latestIdx = indices.reduce((best, idx) =>
              new Date(vehicle.fuelings[idx].date) > new Date(vehicle.fuelings[best].date) ? idx : best
            , indices[0]);
            indices.forEach(idx => {
              if (idx !== latestIdx) vehicle.fuelings[idx].isExpensive = false;
            });
          });
          vehicle.fuelings.forEach((f: any) => {
            if (f.isExpensive) gestorData.alerts += 1;
          });
        });
      });

      return data;
    }, [abastecimentos, selectedMonth, placaToGerente, placaToAdmin]);

    const handleSendAlert = (email: string, mgr: any) => {
        if (email === "NÃO ATRIBUÍDO") {
            toast.error("Este grupo não possui um e-mail de gestor atribuído.");
            return;
        }

        const groupsByPlate: Record<string, string[]> = {};
        let totalAlerts = 0;

        Object.values(mgr.vehicles).forEach((v: any) => {
            v.fuelings.forEach((f: any) => {
                if (f.isExpensive) {
                    if (!groupsByPlate[v.placa]) groupsByPlate[v.placa] = [];
                    groupsByPlate[v.placa].push(
                        `📍 Abastecimento em: ${new Date(f.date).toLocaleDateString('pt-BR')} em ${f.city}${f.motorista ? ` (Motorista: ${f.motorista})` : ''}\n` +
                        `   • Posto Atual: ${f.estabelecimento} (Pago: ${formatBRL(f.price)}/L - ${f.fuel})\n` +
                        `   • DICA: No posto "${f.bestPost}" o preço estava ${formatBRL(f.bestPrice)}/L\n`
                    );
                    totalAlerts++;
                }
            });
        });

        if (totalAlerts === 0) {
            toast.success("Não há alertas de economia pendentes para este gestor.");
            return;
        }

        let bodyLines = `Olá,\n\nIdentificamos ${totalAlerts} abastecimentos realizados em postos com preço acima da média da cidade nos últimos dias.\n\nConfira os detalhes por veículo:\n\n`;
        
        Object.entries(groupsByPlate).forEach(([placa, logs]) => {
            bodyLines += `🚗 VEÍCULO ${placa}:\n`;
            bodyLines += logs.join('\n');
            bodyLines += `\n--------------------------\n\n`;
        });

        bodyLines += `Atenciosamente,\nGestão de Frota`;

        const subject = encodeURIComponent(`OPORTUNIDADE DE ECONOMIA - FROTA CYMI (${selectedMonth})`);
        const body = encodeURIComponent(bodyLines);

        window.location.href = `mailto:${email}?subject=${subject}&body=${body}`;
        toast.success('Gerando e-mail consolidado...');
    };

    const formatBRL = (val: number) => (val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

    if (loading) {
        return (
            <div className="flex items-center justify-center h-64">
                <div className="animate-spin w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full" />
            </div>
        );
    }

    return (
      <div className="space-y-6 pb-20">
        <div className="bg-[#1a1c23] p-8 rounded-[3rem] shadow-2xl flex flex-col md:flex-row justify-between items-center gap-6 border border-white/5">
          <div>
            <h2 className="text-2xl font-black text-white italic tracking-tighter">Gestão por Gerentes</h2>
            <p className="text-orange-500 font-bold text-[10px] uppercase tracking-widest mt-1">Análise de economia e performance por centro de custo</p>
          </div>

          <div className="flex items-center px-6 py-4 bg-white/5 rounded-2xl border border-white/10">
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
        </div>

        <div className="space-y-4">
          {Object.entries(managersData)
            .filter(([email]) => email !== "NÃO ATRIBUÍDO")
            .sort((a, b) => b[1].alerts - a[1].alerts)
            .map(([email, mgr]) => (
            <div key={email} className="bg-white rounded-[2.5rem] shadow-sm border border-gray-100 overflow-hidden">
              <div className="w-full px-8 py-6 flex flex-col md:flex-row justify-between items-center gap-4">
                <div className="flex items-center flex-1">
                  <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mr-5 shadow-lg ${mgr.alerts > 0 ? 'bg-orange-100 text-orange-600' : 'bg-emerald-100 text-emerald-600'}`}>
                    <UserGroupIcon className="w-6 h-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-black text-gray-900 truncate max-w-md">{email}</h3>
                    <div className="flex gap-4 mt-1">
                        <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{Object.keys(mgr.vehicles).length} Veículos</span>
                        <span className="text-[10px] font-black text-emerald-600 uppercase tracking-widest">{formatBRL(mgr.totalSpent)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  {mgr.alerts > 0 && (
                    <div className="px-4 py-2 bg-orange-50 border border-orange-100 rounded-xl flex items-center gap-2">
                       <ExclamationTriangleIcon className="w-4 h-4 text-orange-600" />
                       <span className="text-[10px] font-black text-orange-700 uppercase">{mgr.alerts} Oportunidades de Economia</span>
                    </div>
                  )}
                  
                  <button 
                    onClick={() => handleSendAlert(email, mgr)}
                    className="flex items-center gap-2 px-5 py-2.5 bg-[#0b7336] hover:bg-[#09602c] text-white text-[10px] font-black rounded-xl transition-all shadow-lg shadow-green-500/20"
                  >
                    <EnvelopeIcon className="w-4 h-4" />
                    NOTIFICAR
                  </button>

                  <button 
                    onClick={() => setExpandedGestor(expandedGestor === email ? null : email)}
                    className="p-2 hover:bg-gray-100 rounded-xl transition-colors"
                  >
                    {expandedGestor === email ? <ChevronUpIcon className="w-5 h-5 text-gray-400" /> : <ChevronDownIcon className="w-5 h-5 text-gray-400" />}
                  </button>
                </div>
              </div>

              {expandedGestor === email && (
                <div className="px-8 pb-8 space-y-4 bg-gray-50/30">
                  <div className="h-px bg-gray-100 w-full mb-4" />
                  {Object.values(mgr.vehicles).map((v) => (
                    <div key={v.placa} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
                       <div className="px-6 py-4 bg-gray-50/50 flex justify-between items-center border-b border-gray-100">
                         <div className="flex items-center gap-3">
                            <TruckIcon className="w-4 h-4 text-gray-400" />
                            <span className="font-black text-gray-800 tracking-tighter">{v.placa}</span>
                         </div>
                       </div>
                       <div className="p-4 space-y-2">
                         {v.fuelings.map((f: any, idx: number) => (
                           <div key={idx} className={`p-4 rounded-xl border flex flex-col md:flex-row justify-between items-start md:items-center gap-4 ${f.isExpensive ? 'bg-red-50/50 border-red-100' : 'bg-white border-gray-50'}`}>
                             <div className="flex-1">
                                <div className="flex items-center gap-2 mb-1">
                                   <MapPinIcon className="w-3.5 h-3.5 text-gray-400" />
                                   <span className="text-[10px] font-black text-gray-500 uppercase">{f.city} • {f.estabelecimento}</span>
                                   <span className="text-[10px] font-medium text-gray-400">{new Date(f.date).toLocaleDateString('pt-BR')}</span>
                                </div>
                                <div className="flex items-center gap-3 flex-wrap">
                                   <span className="text-xs font-bold text-gray-700">{f.fuel}</span>
                                   <span className="text-sm font-black text-gray-900">{formatBRL(f.price)} / L</span>
                                   {f.motorista && <span className="text-[10px] font-bold text-gray-500 uppercase">• {f.motorista}</span>}
                                </div>
                             </div>
                             
                             {f.isExpensive ? (
                               <div className="flex items-center gap-4 bg-white p-3 rounded-xl border border-red-200 shadow-sm">
                                  <div className="text-right">
                                     <p className="text-[8px] font-black text-red-500 uppercase tracking-widest">Posto Mais Barato na Cidade</p>
                                     <p className="text-[10px] font-black text-gray-900 truncate max-w-[200px]">{f.bestPost}</p>
                                     <p className="text-[8px] font-bold text-gray-500 uppercase">{f.fuel} • {f.city}</p>
                                     <p className="text-xs font-black text-emerald-600">{formatBRL(f.bestPrice)} / L</p>
                                     {f.bestDate && <p className="text-[8px] font-medium text-gray-400">último registro: {new Date(f.bestDate).toLocaleDateString('pt-BR')}</p>}
                                  </div>
                                  <div className="w-8 h-8 rounded-lg bg-red-100 flex items-center justify-center">
                                     <ArrowDownIcon className="w-4 h-4 text-red-600" />
                                  </div>
                               </div>
                             ) : (
                               <div className="flex items-center gap-2 px-3 py-1.5 bg-emerald-50 text-emerald-600 rounded-lg">
                                  <CheckCircleIcon className="w-4 h-4" />
                                  <span className="text-[10px] font-black uppercase">Economia OK</span>
                               </div>
                             )}
                           </div>
                         ))}
                       </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    );
};

export default RelatorioGestores;
