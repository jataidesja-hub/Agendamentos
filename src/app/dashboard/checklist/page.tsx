"use client";
import { useEffect, useState, useMemo } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { PlusIcon, ClipboardDocumentCheckIcon, EyeIcon, TrashIcon, ArrowDownTrayIcon, PencilIcon, ChevronDownIcon, ChevronUpIcon, DocumentArrowUpIcon, TruckIcon, FolderIcon } from "@heroicons/react/24/outline";
import toast from "react-hot-toast";
import { gerarChecklistPdf } from "@/lib/checklistPdf";
import * as XLSX from "xlsx";

interface Checklist {
  id: string;
  placa: string;
  condutor: string;
  projeto: string;
  data_inspecao: string;
  km_inspecao: string;
  local_inspecao: string;
  created_at: string;
}

interface VeiculoPermitido {
  id: string;
  placa: string;
  projeto: string;
  status: string;
  created_at?: string;
}

interface ProjetoResumo {
  nome: string;
  veiculoIds: string[];
  checklistIds: string[];
  totalVeiculos: number;
  totalChecklists: number;
}

const normalizeProjeto = (s?: string | null) =>
  (s || "").trim().toUpperCase().replace(/\s+/g, " ");

export default function ChecklistPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<"checklists" | "veiculos" | "projetos">("checklists");
  const [lista, setLista] = useState<Checklist[]>([]);
  const [loading, setLoading] = useState(true);
  const [veiculosPermitidos, setVeiculosPermitidos] = useState<VeiculoPermitido[]>([]);
  const [loadingVeiculos, setLoadingVeiculos] = useState(true);
  const [search, setSearch] = useState("");
  const [gerandoPdfId, setGerandoPdfId] = useState<string | null>(null);
  const [isMaster, setIsMaster] = useState(false);
  const [projetosPermitidos, setProjetosPermitidos] = useState<string[] | null>(null);
  const [perfilLoaded, setPerfilLoaded] = useState(false);
  const [expandedVeiculos, setExpandedVeiculos] = useState<Set<string>>(new Set());
  const [baixandoTodos, setBaixandoTodos] = useState(false);
  const [progressoTodos, setProgressoTodos] = useState<{ atual: number; total: number } | null>(null);
  const [showAddPermitido, setShowAddPermitido] = useState(false);
  const [editandoVeiculo, setEditandoVeiculo] = useState<VeiculoPermitido | null>(null);
  const [editPlaca, setEditPlaca] = useState("");
  const [editProjeto, setEditProjeto] = useState("");
  const [salvandoEdicao, setSalvandoEdicao] = useState(false);
  const [editandoProjeto, setEditandoProjeto] = useState<ProjetoResumo | null>(null);
  const [editNomeProjeto, setEditNomeProjeto] = useState("");
  const [salvandoProjeto, setSalvandoProjeto] = useState(false);
  const [excluindoProjetoNome, setExcluindoProjetoNome] = useState<string | null>(null);

  const handleImportarPermitidos = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const bstr = evt.target?.result;
        const wb = XLSX.read(bstr, { type: "binary" });
        const wsname = wb.SheetNames[0];
        const ws = wb.Sheets[wsname];
        const data: any[] = XLSX.utils.sheet_to_json(ws);
        
        let count = 0;
        for (const row of data) {
          const placa = row.PLACA?.toString().trim().toUpperCase();
          const projeto = row.PROJETO?.toString().trim().toUpperCase();
          const status = row.STATUS?.toString().trim();
          
          if (placa && projeto && status && status.toUpperCase() === 'ATIVO') {
            await supabase.from("veiculos_checklist_permitidos").upsert({
              placa,
              projeto,
              status
            }, { onConflict: "placa" });
            count++;
          }
        }
        toast.success(`${count} veículos permitidos importados/atualizados com sucesso!`);
        loadVeiculos();
      } catch (err: any) {
        toast.error("Erro ao importar: " + err.message);
      }
      e.target.value = '';
    };
    reader.readAsBinaryString(file);
  };

  const handleManualAddPermitido = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const placa = (fd.get("placa") as string).trim().toUpperCase();
    const projeto = normalizeProjeto(fd.get("projeto") as string);
    
    if (!placa || !projeto) return toast.error("Preencha placa e projeto");
    
    const { error } = await supabase.from("veiculos_checklist_permitidos").upsert({
      placa,
      projeto,
      status: "Ativo"
    }, { onConflict: "placa" });
    
    if (error) {
      toast.error(error.message);
    } else {
      toast.success("Veículo/Projeto adicionado!");
      setShowAddPermitido(false);
      loadVeiculos();
    }
  };

  const abrirEdicaoVeiculo = (veiculo: VeiculoPermitido) => {
    setEditandoVeiculo(veiculo);
    setEditPlaca(veiculo.placa || "");
    setEditProjeto(veiculo.projeto || "");
  };

  const handleSalvarEdicaoVeiculo = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editandoVeiculo || salvandoEdicao) return;

    const novaPlaca = editPlaca.trim().toUpperCase();
    const novoProjeto = normalizeProjeto(editProjeto);
    const placaAntiga = (editandoVeiculo.placa || "").trim().toUpperCase();
    const projetoAntigo = normalizeProjeto(editandoVeiculo.projeto);

    if (!novaPlaca || !novoProjeto) {
      toast.error("Preencha placa e projeto");
      return;
    }

    if (novaPlaca === placaAntiga && novoProjeto === projetoAntigo) {
      setEditandoVeiculo(null);
      return;
    }

    setSalvandoEdicao(true);
    try {
      const { error: errVeic } = await supabase
        .from("veiculos_checklist_permitidos")
        .update({ placa: novaPlaca, projeto: novoProjeto })
        .eq("id", editandoVeiculo.id);

      if (errVeic) {
        if (errVeic.code === "23505") {
          toast.error("Já existe um veículo cadastrado com esta placa.");
        } else {
          toast.error("Erro ao atualizar veículo: " + errVeic.message);
        }
        return;
      }

      const matchingIds = lista
        .filter(c => (c.placa || "").trim().toUpperCase() === placaAntiga)
        .map(c => c.id);

      let checklistErrMsg: string | null = null;
      if (matchingIds.length > 0) {
        const { error: errById } = await supabase
          .from("informe_checklist")
          .update({ placa: novaPlaca, projeto: novoProjeto })
          .in("id", matchingIds);
        if (errById) checklistErrMsg = errById.message;
      }
      const { error: errByPlaca } = await supabase
        .from("informe_checklist")
        .update({ placa: novaPlaca, projeto: novoProjeto })
        .ilike("placa", placaAntiga);
      if (errByPlaca && !checklistErrMsg) checklistErrMsg = errByPlaca.message;

      if (checklistErrMsg) {
        toast.error("Veículo atualizado, mas erro ao atualizar checklists: " + checklistErrMsg);
      } else {
        toast.success("Veículo e checklists atualizados!");
      }
      setEditandoVeiculo(null);
      await Promise.all([loadVeiculos(), load()]);
    } finally {
      setSalvandoEdicao(false);
    }
  };

  const abrirEdicaoProjeto = (proj: ProjetoResumo) => {
    setEditandoProjeto(proj);
    setEditNomeProjeto(proj.nome);
  };

  const handleSalvarEdicaoProjeto = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editandoProjeto || salvandoProjeto || !isMaster) return;

    const novoNome = normalizeProjeto(editNomeProjeto);
    if (!novoNome) {
      toast.error("Informe o nome do projeto");
      return;
    }

    if (novoNome === editandoProjeto.nome) {
      setEditandoProjeto(null);
      return;
    }

    setSalvandoProjeto(true);
    try {
      let errMsg: string | null = null;

      if (editandoProjeto.veiculoIds.length > 0) {
        const { error } = await supabase
          .from("veiculos_checklist_permitidos")
          .update({ projeto: novoNome })
          .in("id", editandoProjeto.veiculoIds);
        if (error) errMsg = error.message;
      }

      if (editandoProjeto.checklistIds.length > 0) {
        const { error } = await supabase
          .from("informe_checklist")
          .update({ projeto: novoNome })
          .in("id", editandoProjeto.checklistIds);
        if (error && !errMsg) errMsg = error.message;
      }

      if (errMsg) {
        toast.error("Erro ao atualizar projeto: " + errMsg);
        return;
      }

      toast.success("Projeto atualizado!");
      setEditandoProjeto(null);
      await Promise.all([loadVeiculos(), load()]);
    } finally {
      setSalvandoProjeto(false);
    }
  };

  const handleExcluirProjeto = async (proj: ProjetoResumo) => {
    if (!isMaster || proj.veiculoIds.length === 0 || excluindoProjetoNome) return;
    if (!confirm(`Remover o projeto "${proj.nome}" do checklist? Isso removerá ${proj.totalVeiculos} veículo(s) cadastrado(s) e manterá os ${proj.totalChecklists} checklist(s) já registrados.`)) {
      return;
    }

    setExcluindoProjetoNome(proj.nome);
    try {
      const { error } = await supabase
        .from("veiculos_checklist_permitidos")
        .delete()
        .in("id", proj.veiculoIds);

      if (error) {
        toast.error("Erro ao excluir projeto: " + error.message);
        return;
      }

      toast.success(`Projeto "${proj.nome}" removido do checklist!`);
      await loadVeiculos();
    } finally {
      setExcluindoProjetoNome(null);
    }
  };

  const handleDownloadPdf = async (id: string) => {
    setGerandoPdfId(id);
    try {
      const { data } = await supabase.from("informe_checklist").select("*").eq("id", id).single();
      if (data) await gerarChecklistPdf(data);
    } catch (e: any) {
      toast.error("Erro ao gerar PDF: " + e.message);
    } finally {
      setGerandoPdfId(null);
    }
  };

  const handleDownloadTodos = async () => {
    if (baixandoTodos) return;
    if (!confirm(`Baixar ${lista.length} PDF(s)? Isso pode demorar alguns segundos.`)) return;
    setBaixandoTodos(true);
    setProgressoTodos({ atual: 0, total: lista.length });
    try {
      const { data: todos } = await supabase.from("informe_checklist").select("*").order("created_at", { ascending: false });
      if (!todos) return;
      for (let i = 0; i < todos.length; i++) {
        setProgressoTodos({ atual: i + 1, total: todos.length });
        try {
          await gerarChecklistPdf(todos[i]);
          await new Promise(r => setTimeout(r, 300));
        } catch {}
      }
      toast.success(`${todos.length} PDF(s) gerados!`);
    } catch (e: any) {
      toast.error("Erro: " + e.message);
    } finally {
      setBaixandoTodos(false);
      setProgressoTodos(null);
    }
  };

  useEffect(() => {
    fetchPerfil();
    load();
    loadVeiculos();
  }, []);

  const fetchPerfil = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data } = await supabase
        .from('perfis_acesso')
        .select('master, projetos_acesso')
        .eq('email', session.user.email)
        .single();
      if (data?.master) {
        setIsMaster(true);
        setProjetosPermitidos(null);
      } else if (data) {
        setProjetosPermitidos(data.projetos_acesso || []);
      }
    } finally {
      setPerfilLoaded(true);
    }
  };

  const loadVeiculos = async () => {
    setLoadingVeiculos(true);
    const { data, error } = await supabase
      .from("veiculos_checklist_permitidos")
      .select("id, placa, projeto, status, created_at")
      .order("projeto", { ascending: true })
      .order("placa", { ascending: true });
    if (!error) setVeiculosPermitidos(data || []);
    setLoadingVeiculos(false);
  };

  const load = async () => {
    setLoading(true);
    const { data } = await supabase
      .from("informe_checklist")
      .select("id, placa, condutor, projeto, data_inspecao, km_inspecao, local_inspecao, created_at")
      .order("created_at", { ascending: false });
    setLista(data || []);
    setLoading(false);
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Excluir este checklist?")) return;
    const { error } = await supabase.from("informe_checklist").delete().eq("id", id);
    if (error) { toast.error("Erro ao excluir"); return; }
    toast.success("Excluído!");
    setLista(prev => prev.filter(c => c.id !== id));
  };
  const filtrado = lista.filter(c =>
    (c.placa || "").toLowerCase().includes(search.toLowerCase()) ||
    (c.condutor || "").toLowerCase().includes(search.toLowerCase()) ||
    (c.projeto || "").toLowerCase().includes(search.toLowerCase())
  );

  // Group by "projeto" -> "placa" -> checklists[]
  const groupedChecklists = useMemo(() => {
    const projects: Record<string, Record<string, Checklist[]>> = {};
    filtrado.forEach(c => {
      const p = (c.projeto || "SEM PROJETO DEFINIDO").trim().toUpperCase().replace(/\s+/g, ' ');
      const v = (c.placa || "S/P").trim().toUpperCase();
      if (!projects[p]) projects[p] = {};
      if (!projects[p][v]) projects[p][v] = [];
      projects[p][v].push(c);
    });

    // Sort checklists inside each placa by date (newest first)
    for (const p in projects) {
      for (const v in projects[p]) {
        projects[p][v].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      }
    }
    return projects;
  }, [filtrado]);

  const meusVeiculos = useMemo(() => {
    if (!perfilLoaded) return [];
    return veiculosPermitidos.filter(v => {
      if (isMaster || projetosPermitidos === null) return true;
      const proj = normalizeProjeto(v.projeto);
      return projetosPermitidos.some(p => normalizeProjeto(p) === proj);
    });
  }, [veiculosPermitidos, isMaster, projetosPermitidos, perfilLoaded]);

  const veiculosFiltrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return meusVeiculos;
    return meusVeiculos.filter(v =>
      (v.placa || "").toLowerCase().includes(q) ||
      (v.projeto || "").toLowerCase().includes(q)
    );
  }, [meusVeiculos, search]);

  const groupedVeiculos = useMemo(() => {
    const groups: Record<string, VeiculoPermitido[]> = {};
    veiculosFiltrados.forEach(v => {
      const p = normalizeProjeto(v.projeto) || "SEM PROJETO DEFINIDO";
      if (!groups[p]) groups[p] = [];
      groups[p].push(v);
    });
    for (const p in groups) {
      groups[p].sort((a, b) => (a.placa || "").localeCompare(b.placa || ""));
    }
    return groups;
  }, [veiculosFiltrados]);

  const checklistsPorPlaca = useMemo(() => {
    const counts: Record<string, number> = {};
    lista.forEach(c => {
      const placa = (c.placa || "").trim().toUpperCase();
      if (placa) counts[placa] = (counts[placa] || 0) + 1;
    });
    return counts;
  }, [lista]);

  const projetosDisponiveis = useMemo(() => {
    const set = new Set<string>();
    veiculosPermitidos.forEach(v => {
      const p = normalizeProjeto(v.projeto);
      if (p) set.add(p);
    });
    (projetosPermitidos || []).forEach(p => {
      const np = normalizeProjeto(p);
      if (np) set.add(np);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [veiculosPermitidos, projetosPermitidos]);

  const projetosResumo = useMemo<ProjetoResumo[]>(() => {
    const map: Record<string, { veiculoIds: string[]; checklistIds: string[] }> = {};

    veiculosPermitidos.forEach(v => {
      const nome = normalizeProjeto(v.projeto);
      if (!nome) return;
      if (!map[nome]) map[nome] = { veiculoIds: [], checklistIds: [] };
      map[nome].veiculoIds.push(v.id);
    });

    lista.forEach(c => {
      const nome = normalizeProjeto(c.projeto);
      if (!nome) return;
      if (!map[nome]) map[nome] = { veiculoIds: [], checklistIds: [] };
      map[nome].checklistIds.push(c.id);
    });

    return Object.entries(map)
      .map(([nome, info]) => ({
        nome,
        veiculoIds: info.veiculoIds,
        checklistIds: info.checklistIds,
        totalVeiculos: info.veiculoIds.length,
        totalChecklists: info.checklistIds.length,
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome));
  }, [veiculosPermitidos, lista]);

  const projetosFiltrados = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projetosResumo;
    return projetosResumo.filter(p => p.nome.toLowerCase().includes(q));
  }, [projetosResumo, search]);

  const toggleVeiculo = (projeto: string, placa: string) => {
    const key = `${projeto}_${placa}`;
    setExpandedVeiculos(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-black text-gray-900 dark:text-white">
            Informe de Controle de Veículos
          </h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
            {lista.length} checklist{lista.length !== 1 ? "s" : ""} registrado{lista.length !== 1 ? "s" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            onClick={handleDownloadTodos}
            disabled={baixandoTodos}
            className="flex items-center gap-2 px-5 py-3 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 font-bold rounded-2xl shadow-sm hover:bg-gray-50 dark:hover:bg-gray-700 transition-all active:scale-95 disabled:opacity-60"
          >
            {baixandoTodos ? (
              <>
                <div className="w-4 h-4 border-2 border-[#0b7336] border-t-transparent rounded-full animate-spin" />
                {progressoTodos ? `${progressoTodos.atual}/${progressoTodos.total}` : "Gerando..."}
              </>
            ) : (
              <>
                <ArrowDownTrayIcon className="w-5 h-5" />
                Baixar Todos PDFs
              </>
            )}
          </button>
          {isMaster && (
            <label className="flex items-center gap-2 px-5 py-3 bg-gray-800 hover:bg-black text-white font-bold rounded-2xl shadow-sm cursor-pointer transition-all active:scale-95">
              <DocumentArrowUpIcon className="w-5 h-5" />
              Importar Frota
              <input type="file" accept=".xlsx, .xls, .csv" className="hidden" onChange={handleImportarPermitidos} />
            </label>
          )}
          <button
            onClick={() => setShowAddPermitido(true)}
            className="flex items-center gap-2 px-5 py-3 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold rounded-2xl shadow-sm transition-all active:scale-95"
          >
            <PlusIcon className="w-5 h-5" />
            Vincular Veículo/Projeto
          </button>
          <button
            onClick={() => router.push("/dashboard/checklist/novo")}
            className="flex items-center gap-2 px-5 py-3 bg-[#0b7336] hover:bg-[#09602c] text-white font-bold rounded-2xl shadow-lg transition-all active:scale-95"
          >
            <PlusIcon className="w-5 h-5" />
            Novo Checklist
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 bg-white/70 dark:bg-gray-800/70 backdrop-blur border border-gray-200 dark:border-gray-700 p-1.5 rounded-2xl w-fit">
        <button
          onClick={() => setActiveTab("checklists")}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all ${
            activeTab === "checklists"
              ? "bg-[#0b7336] text-white shadow-sm"
              : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/50"
          }`}
        >
          <ClipboardDocumentCheckIcon className="w-4 h-4" />
          Checklists
          <span className={`text-xs px-2 py-0.5 rounded-lg ${activeTab === "checklists" ? "bg-white/20 text-white" : "bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300"}`}>
            {lista.length}
          </span>
        </button>
        <button
          onClick={() => setActiveTab("veiculos")}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all ${
            activeTab === "veiculos"
              ? "bg-[#0b7336] text-white shadow-sm"
              : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/50"
          }`}
        >
          <TruckIcon className="w-4 h-4" />
          Veículos Cadastrados
          <span className={`text-xs px-2 py-0.5 rounded-lg ${activeTab === "veiculos" ? "bg-white/20 text-white" : "bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300"}`}>
            {meusVeiculos.length}
          </span>
        </button>
        {isMaster && (
          <button
            onClick={() => setActiveTab("projetos")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all ${
              activeTab === "projetos"
                ? "bg-[#0b7336] text-white shadow-sm"
                : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700/50"
            }`}
          >
            <FolderIcon className="w-4 h-4" />
            Projetos
            <span className={`text-xs px-2 py-0.5 rounded-lg ${activeTab === "projetos" ? "bg-white/20 text-white" : "bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300"}`}>
              {projetosResumo.length}
            </span>
          </button>
        )}
      </div>

      {/* Search */}
      <input
        type="text"
        placeholder={
          activeTab === "checklists"
            ? "Buscar por placa, condutor ou projeto..."
            : activeTab === "veiculos"
              ? "Buscar veículo por placa ou projeto..."
              : "Buscar projeto..."
        }
        value={search}
        onChange={e => setSearch(e.target.value)}
        className="w-full px-4 py-3 bg-white/70 dark:bg-gray-800/70 backdrop-blur border border-gray-200 dark:border-gray-700 rounded-2xl text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#0b7336]"
      />

      {/* Content */}
      {activeTab === "checklists" ? (
        loading ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-2 border-[#0b7336] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : filtrado.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <ClipboardDocumentCheckIcon className="w-16 h-16 text-gray-300 dark:text-gray-600" />
            <p className="text-gray-400 dark:text-gray-500 font-medium">Nenhum checklist encontrado</p>
            <button
              onClick={() => router.push("/dashboard/checklist/novo")}
              className="px-5 py-2 bg-[#0b7336] text-white font-bold rounded-xl text-sm"
            >
              Criar primeiro checklist
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {Object.entries(groupedChecklists).sort(([a], [b]) => a.localeCompare(b)).map(([projeto, veiculosObj]) => (
              <div key={projeto} className="space-y-4">
                <h2 className="text-xl font-black text-gray-800 dark:text-gray-200 uppercase tracking-widest border-b border-gray-200 dark:border-gray-800 pb-2 flex items-center gap-2">
                  {projeto} <span className="text-sm px-2 py-0.5 bg-gray-200 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-lg">{Object.keys(veiculosObj).length} veículos</span>
                </h2>
                <div className="space-y-3">
                  {Object.entries(veiculosObj).sort(([a], [b]) => a.localeCompare(b)).map(([placa, items]) => {
                    const key = `${projeto}_${placa}`;
                    const isExpanded = expandedVeiculos.has(key);
                    const maisRecente = items[0];

                    return (
                      <div key={key} className="bg-white/70 dark:bg-gray-800/70 backdrop-blur border border-gray-200/50 dark:border-gray-700/50 rounded-2xl shadow-sm hover:shadow-md transition-all overflow-hidden">
                        <div 
                          onClick={() => toggleVeiculo(projeto, placa)}
                          className="flex items-center justify-between p-4 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-700/30 transition-colors"
                        >
                          <div className="flex items-center gap-4">
                            <div className="w-10 h-10 bg-[#0b7336]/10 dark:bg-[#0b7336]/20 rounded-xl flex items-center justify-center">
                              <ClipboardDocumentCheckIcon className="w-5 h-5 text-[#0b7336] dark:text-[#298d4a]" />
                            </div>
                            <div>
                              <p className="font-black text-gray-900 dark:text-white text-lg tracking-wide leading-none">{placa}</p>
                              <div className="flex items-center gap-2 mt-1">
                                <span className="text-xs text-gray-500 font-bold">{items.length} checklist{items.length !== 1 ? "s" : ""}</span>
                                <span className="text-xs text-gray-300 dark:text-gray-600">•</span>
                                <span className="text-xs text-gray-400">Último: {maisRecente.data_inspecao ? new Date(maisRecente.data_inspecao + "T12:00:00").toLocaleDateString("pt-BR") : "—"}</span>
                              </div>
                            </div>
                          </div>
                          <button className="p-2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors">
                            {isExpanded ? <ChevronUpIcon className="w-5 h-5" /> : <ChevronDownIcon className="w-5 h-5" />}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="border-t border-gray-100 dark:border-gray-700/50 bg-gray-50/50 dark:bg-gray-900/20 p-4 pt-2">
                            <div className="space-y-2 mt-2">
                              {items.map(item => (
                                <div key={item.id} className="flex items-center justify-between bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 p-3 rounded-xl shadow-sm">
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 mb-1">
                                      <span className="text-xs font-bold text-gray-700 dark:text-gray-300">{item.data_inspecao ? new Date(item.data_inspecao + "T12:00:00").toLocaleDateString("pt-BR") : "—"}</span>
                                      <span className="text-[10px] text-gray-400 uppercase">KM: {item.km_inspecao || "—"}</span>
                                    </div>
                                    <p className="text-xs text-gray-500 truncate">{item.condutor || "Sem condutor"} {item.local_inspecao ? `• ${item.local_inspecao}` : ""}</p>
                                  </div>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button onClick={() => router.push(`/dashboard/checklist/${item.id}`)} className="p-1.5 rounded-lg bg-blue-50 dark:bg-blue-900/30 text-blue-600 dark:text-blue-400 hover:bg-blue-100 transition-colors" title="Visualizar">
                                      <EyeIcon className="w-4 h-4" />
                                    </button>
                                    <button onClick={() => handleDownloadPdf(item.id)} disabled={gerandoPdfId === item.id} className="p-1.5 rounded-lg bg-green-50 dark:bg-green-900/30 text-[#0b7336] dark:text-green-400 hover:bg-green-100 transition-colors disabled:opacity-50" title="Baixar PDF">
                                      {gerandoPdfId === item.id ? <div className="w-4 h-4 border-2 border-[#0b7336] border-t-transparent rounded-full animate-spin" /> : <ArrowDownTrayIcon className="w-4 h-4" />}
                                    </button>
                                    {isMaster && (
                                      <>
                                        <button onClick={() => router.push(`/dashboard/checklist/novo?id=${item.id}`)} className="p-1.5 rounded-lg bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 hover:bg-amber-100 transition-colors" title="Editar">
                                          <PencilIcon className="w-4 h-4" />
                                        </button>
                                        <button onClick={() => handleDelete(item.id)} className="p-1.5 rounded-lg bg-red-50 dark:bg-red-900/30 text-red-500 dark:text-red-400 hover:bg-red-100 transition-colors" title="Excluir">
                                          <TrashIcon className="w-4 h-4" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )
      ) : activeTab === "veiculos" ? (
        loadingVeiculos || !perfilLoaded ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-2 border-[#0b7336] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : veiculosFiltrados.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <TruckIcon className="w-16 h-16 text-gray-300 dark:text-gray-600" />
            <p className="text-gray-400 dark:text-gray-500 font-medium">Nenhum veículo cadastrado encontrado</p>
            <button
              onClick={() => setShowAddPermitido(true)}
              className="px-5 py-2 bg-[#0b7336] text-white font-bold rounded-xl text-sm"
            >
              Vincular veículo/projeto
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {Object.entries(groupedVeiculos).sort(([a], [b]) => a.localeCompare(b)).map(([projeto, veiculos]) => (
              <div key={projeto} className="space-y-4">
                <h2 className="text-xl font-black text-gray-800 dark:text-gray-200 uppercase tracking-widest border-b border-gray-200 dark:border-gray-800 pb-2 flex items-center gap-2">
                  {projeto}
                  <span className="text-sm px-2 py-0.5 bg-gray-200 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-lg">
                    {veiculos.length} veículo{veiculos.length !== 1 ? "s" : ""}
                  </span>
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {veiculos.map(veiculo => {
                    const placaNorm = (veiculo.placa || "").trim().toUpperCase();
                    const totalChecklists = checklistsPorPlaca[placaNorm] || 0;
                    const ativo = (veiculo.status || "").toUpperCase() === "ATIVO";

                    return (
                      <div
                        key={veiculo.id}
                        className="flex items-center justify-between bg-white/70 dark:bg-gray-800/70 backdrop-blur border border-gray-200/50 dark:border-gray-700/50 rounded-2xl p-4 shadow-sm hover:shadow-md transition-all"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-10 h-10 bg-[#0b7336]/10 dark:bg-[#0b7336]/20 rounded-xl flex items-center justify-center shrink-0">
                            <TruckIcon className="w-5 h-5 text-[#0b7336] dark:text-[#298d4a]" />
                          </div>
                          <div className="min-w-0">
                            <p className="font-black text-gray-900 dark:text-white text-base tracking-wide truncate">
                              {placaNorm}
                            </p>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded ${ativo ? "bg-green-100 dark:bg-green-900/30 text-[#0b7336] dark:text-green-400" : "bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-400"}`}>
                                {veiculo.status || "Ativo"}
                              </span>
                              <span className="text-xs text-gray-400">
                                {totalChecklists} checklist{totalChecklists !== 1 ? "s" : ""}
                              </span>
                            </div>
                          </div>
                        </div>
                        <button
                          onClick={() => abrirEdicaoVeiculo(veiculo)}
                          className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/50 font-bold text-xs transition-colors shrink-0"
                          title="Alterar placa ou projeto"
                        >
                          <PencilIcon className="w-4 h-4" />
                          Alterar
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )
      ) : isMaster ? (
        loading || loadingVeiculos ? (
          <div className="flex justify-center py-16">
            <div className="w-8 h-8 border-2 border-[#0b7336] border-t-transparent rounded-full animate-spin" />
          </div>
        ) : projetosFiltrados.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 gap-4">
            <FolderIcon className="w-16 h-16 text-gray-300 dark:text-gray-600" />
            <p className="text-gray-400 dark:text-gray-500 font-medium">Nenhum projeto encontrado</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {projetosFiltrados.map(proj => (
              <div
                key={proj.nome}
                className="flex items-center justify-between gap-3 bg-white/70 dark:bg-gray-800/70 backdrop-blur border border-gray-200/50 dark:border-gray-700/50 rounded-2xl p-4 shadow-sm hover:shadow-md transition-all"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 bg-[#0b7336]/10 dark:bg-[#0b7336]/20 rounded-xl flex items-center justify-center shrink-0">
                    <FolderIcon className="w-5 h-5 text-[#0b7336] dark:text-[#298d4a]" />
                  </div>
                  <div className="min-w-0">
                    <p className="font-black text-gray-900 dark:text-white text-base tracking-wide truncate">
                      {proj.nome}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5">
                      <span className={`text-xs font-bold ${proj.totalVeiculos > 0 ? "text-[#0b7336] dark:text-green-400" : "text-gray-400"}`}>
                        {proj.totalVeiculos} veículo{proj.totalVeiculos !== 1 ? "s" : ""}
                      </span>
                      <span className="text-xs text-gray-300 dark:text-gray-600">•</span>
                      <span className="text-xs text-gray-400">
                        {proj.totalChecklists} checklist{proj.totalChecklists !== 1 ? "s" : ""}
                      </span>
                      {proj.totalVeiculos === 0 && (
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                          Histórico
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => abrirEdicaoProjeto(proj)}
                    className="p-2 rounded-xl bg-amber-50 dark:bg-amber-900/30 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors"
                    title="Editar projeto"
                  >
                    <PencilIcon className="w-4 h-4" />
                  </button>
                  {proj.totalVeiculos > 0 && (
                    <button
                      onClick={() => handleExcluirProjeto(proj)}
                      disabled={excluindoProjetoNome === proj.nome}
                      className="p-2 rounded-xl bg-red-50 dark:bg-red-900/30 text-red-500 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/50 transition-colors disabled:opacity-50"
                      title="Remover veículos do projeto do checklist"
                    >
                      <TrashIcon className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      <datalist id="projetos-disponiveis">
        {projetosDisponiveis.map(p => (
          <option key={p} value={p} />
        ))}
      </datalist>

      {/* Modal Add Permitido */}
      {showAddPermitido && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleManualAddPermitido} className="bg-white dark:bg-gray-800 rounded-3xl p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-black text-gray-900 dark:text-white mb-4">Vincular Veículo e Projeto</h3>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Placa (ex: ABC1234)</label>
                <input name="placa" required className="w-full px-4 py-3 bg-gray-100 dark:bg-gray-900 border-0 rounded-xl uppercase font-black text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]" />
              </div>
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Projeto</label>
                <input name="projeto" list="projetos-disponiveis" required className="w-full px-4 py-3 bg-gray-100 dark:bg-gray-900 border-0 rounded-xl uppercase font-black text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]" />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setShowAddPermitido(false)} className="px-5 py-2.5 rounded-xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200">Cancelar</button>
              <button type="submit" className="px-5 py-2.5 rounded-xl font-bold text-white bg-[#0b7336] hover:bg-[#09602c]">Salvar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Editar Veículo */}
      {editandoVeiculo && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSalvarEdicaoVeiculo} className="bg-white dark:bg-gray-800 rounded-3xl p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-black text-gray-900 dark:text-white mb-1">Alterar Veículo</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
              A alteração também será aplicada aos checklists já registrados desta placa.
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Placa</label>
                <input
                  value={editPlaca}
                  onChange={e => setEditPlaca(e.target.value)}
                  required
                  className="w-full px-4 py-3 bg-gray-100 dark:bg-gray-900 border-0 rounded-xl uppercase font-black text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]"
                />
              </div>
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Projeto</label>
                <input
                  value={editProjeto}
                  onChange={e => setEditProjeto(e.target.value)}
                  list="projetos-disponiveis"
                  required
                  className="w-full px-4 py-3 bg-gray-100 dark:bg-gray-900 border-0 rounded-xl uppercase font-black text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={salvandoEdicao}
                onClick={() => setEditandoVeiculo(null)}
                className="px-5 py-2.5 rounded-xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={salvandoEdicao}
                className="px-5 py-2.5 rounded-xl font-bold text-white bg-[#0b7336] hover:bg-[#09602c] disabled:opacity-50"
              >
                {salvandoEdicao ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Modal Editar Projeto (Master) */}
      {editandoProjeto && isMaster && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={handleSalvarEdicaoProjeto} className="bg-white dark:bg-gray-800 rounded-3xl p-6 w-full max-w-md shadow-2xl">
            <h3 className="text-xl font-black text-gray-900 dark:text-white mb-1">Editar Projeto</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-4">
              Atualiza {editandoProjeto.totalVeiculos} veículo(s) e {editandoProjeto.totalChecklists} checklist(s) vinculados a este projeto.
            </p>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-bold text-gray-700 dark:text-gray-300 mb-1">Nome do Projeto</label>
                <input
                  value={editNomeProjeto}
                  onChange={e => setEditNomeProjeto(e.target.value)}
                  required
                  className="w-full px-4 py-3 bg-gray-100 dark:bg-gray-900 border-0 rounded-xl uppercase font-black text-gray-900 dark:text-white focus:ring-2 focus:ring-[#0b7336]"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={salvandoProjeto}
                onClick={() => setEditandoProjeto(null)}
                className="px-5 py-2.5 rounded-xl font-bold text-gray-600 bg-gray-100 hover:bg-gray-200 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={salvandoProjeto}
                className="px-5 py-2.5 rounded-xl font-bold text-white bg-[#0b7336] hover:bg-[#09602c] disabled:opacity-50"
              >
                {salvandoProjeto ? "Salvando..." : "Salvar"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
