"use client";

import React, { useState, useMemo } from "react";
import { ArrowDownTrayIcon, XMarkIcon, CheckIcon } from "@heroicons/react/24/outline";
import * as XLSX from "xlsx";
import toast from "react-hot-toast";
import { dataCache } from "@/lib/cache";

interface Props {
  abastecimentos: any[];
  availableMonths: string[];
  currentMonth: string;
  projetosPermitidos: string[] | null;
}

const HEADERS = [
  "DATA TRANSACAO",
  "PLACA",
  "TIPO FROTA",
  "MODELO VEICULO",
  "ANO",
  "MATRICULA",
  "NOME MOTORISTA",
  "TIPO COMBUSTIVEL",
  "LITROS",
  "VL/LITRO",
  "HODOMETRO OU HORIMETRO",
  "KM RODADOS OU HORAS TRABALHADAS",
  "KM/LITRO OU LITROS/HORA",
  "VALOR EMISSAO",
  "NOME ESTABELECIMENTO",
  "CIDADE",
  "UF",
  "INFORMACAO ADICIONAL",
];

function formatDateBR(val: any): string {
  if (!val) return "";
  const str = String(val).trim();
  const datePart = str.split("T")[0].split(" ")[0];
  const parts = datePart.split("-");
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return str;
}

export default function RelatorioExcelButton({
  abastecimentos,
  availableMonths,
  currentMonth,
  projetosPermitidos,
}: Props) {
  const [open, setOpen] = useState(false);
  const [selectedMonths, setSelectedMonths] = useState<Set<string>>(new Set());
  const [generating, setGenerating] = useState(false);

  const handleOpen = () => {
    setSelectedMonths(new Set(currentMonth ? [currentMonth] : availableMonths.slice(0, 1)));
    setOpen(true);
  };

  const toggleMonth = (m: string) => {
    setSelectedMonths((prev) => {
      const next = new Set(prev);
      next.has(m) ? next.delete(m) : next.add(m);
      return next;
    });
  };

  const sortedSelected = useMemo(
    () => Array.from(selectedMonths).sort(),
    [selectedMonths]
  );

  const generateExcel = () => {
    if (selectedMonths.size === 0) {
      toast.error("Selecione ao menos um mês.");
      return;
    }

    setGenerating(true);
    try {
      const normalize = (p: string) =>
        p?.toString().replace(/[^a-zA-Z0-9]/g, "").toUpperCase().trim() || "";
      const placaToProject = dataCache.placaToProject || new Map<string, string>();
      const placaToModel = dataCache.placaToModel || new Map<string, string>();

      const filtered = abastecimentos
        .filter((a: any) => {
          if (!a.data_transacao) return false;
          const m = String(a.data_transacao).slice(0, 7);
          if (!selectedMonths.has(m)) return false;

          if (projetosPermitidos) {
            const normPlaca = normalize(a.placa);
            const proj = String(a.projeto || placaToProject.get(normPlaca) || "SEM PROJETO").toUpperCase();
            if (!projetosPermitidos.some((p) => p.toUpperCase() === proj)) return false;
          }
          return true;
        })
        .sort((a: any, b: any) =>
          String(a.data_transacao || "").localeCompare(String(b.data_transacao || ""))
        );

      if (filtered.length === 0) {
        toast.error("Nenhum abastecimento encontrado para o período selecionado.");
        return;
      }

      const rows = filtered.map((a: any) => {
        const normPlaca = normalize(a.placa);
        const proj = a.informacao_adicional || a.projeto || placaToProject.get(normPlaca) || "";
        const modelo = a.modelo_veiculo || placaToModel.get(normPlaca) || "";

        return {
          "DATA TRANSACAO": formatDateBR(a.data_transacao),
          "PLACA": a.placa || "",
          "TIPO FROTA": a.tipo_frota || "",
          "MODELO VEICULO": modelo,
          "ANO": a.ano || "",
          "MATRICULA": a.matricula || "",
          "NOME MOTORISTA": a.nome_motorista || "",
          "TIPO COMBUSTIVEL": a.tipo_combustivel || "",
          "LITROS": Number(a.litros) || 0,
          "VL/LITRO": Number(a.valor_litro) || 0,
          "HODOMETRO OU HORIMETRO": Number(a.hodometro_horimetro) || 0,
          "KM RODADOS OU HORAS TRABALHADAS": Number(a.km_rodados_horas ?? a.km_rodados) || 0,
          "KM/LITRO OU LITROS/HORA": Number(a.km_litro) || 0,
          "VALOR EMISSAO": Number(a.valor_emissao) || 0,
          "NOME ESTABELECIMENTO": a.estabelecimento || a.nome_estabelecimento || "",
          "CIDADE": a.cidade || "",
          "UF": a.uf || "",
          "INFORMACAO ADICIONAL": proj,
        };
      });

      const ws = XLSX.utils.json_to_sheet(rows, { header: HEADERS });
      ws["!cols"] = [
        { wch: 16 }, // DATA TRANSACAO
        { wch: 11 }, // PLACA
        { wch: 12 }, // TIPO FROTA
        { wch: 22 }, // MODELO VEICULO
        { wch: 8 },  // ANO
        { wch: 12 }, // MATRICULA
        { wch: 32 }, // NOME MOTORISTA
        { wch: 20 }, // TIPO COMBUSTIVEL
        { wch: 10 }, // LITROS
        { wch: 11 }, // VL/LITRO
        { wch: 18 }, // HODOMETRO OU HORIMETRO
        { wch: 18 }, // KM RODADOS OU HORAS TRABALHADAS
        { wch: 18 }, // KM/LITRO OU LITROS/HORA
        { wch: 14 }, // VALOR EMISSAO
        { wch: 30 }, // NOME ESTABELECIMENTO
        { wch: 22 }, // CIDADE
        { wch: 6 },  // UF
        { wch: 22 }, // INFORMACAO ADICIONAL
      ];

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Abastecimentos");

      const periodoStr =
        sortedSelected.length === 1
          ? sortedSelected[0]
          : `${sortedSelected[0]}_a_${sortedSelected[sortedSelected.length - 1]}`;

      XLSX.writeFile(wb, `Relatorio_Abastecimentos_${periodoStr}.xlsx`);
      toast.success(`Excel gerado com ${filtered.length} registros!`);
      setOpen(false);
    } catch (err: any) {
      console.error(err);
      toast.error("Erro ao gerar Excel: " + (err.message || err));
    } finally {
      setGenerating(false);
    }
  };

  return (
    <>
      <button
        onClick={handleOpen}
        className="flex items-center gap-2 px-5 py-3.5 rounded-2xl text-sm font-black bg-teal-600 hover:bg-teal-700 text-white shadow-lg shadow-teal-500/20 transition-all"
      >
        <ArrowDownTrayIcon className="w-4 h-4" /> RELATÓRIO EXCEL
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-gray-900 rounded-[2.5rem] p-8 w-full max-w-lg shadow-2xl border border-gray-100 dark:border-gray-800">
            <div className="flex justify-between items-center mb-6">
              <div>
                <h3 className="text-xl font-black text-gray-900 dark:text-white">Baixar Relatório Excel</h3>
                <p className="text-xs text-gray-500 mt-1">Selecione os meses para exportar na planilha completa</p>
              </div>
              <button onClick={() => setOpen(false)} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl">
                <XMarkIcon className="w-5 h-5 text-gray-400" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 max-h-60 overflow-y-auto mb-6">
              {availableMonths.map((m) => (
                <button
                  key={m}
                  onClick={() => toggleMonth(m)}
                  className={`px-3 py-2 rounded-xl text-xs font-black uppercase tracking-wide transition-all border ${
                    selectedMonths.has(m)
                      ? "bg-teal-600 border-teal-600 text-white"
                      : "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-teal-400"
                  }`}
                >
                  {selectedMonths.has(m) && <CheckIcon className="w-3 h-3 inline mr-1" />}
                  {new Date(m + "-02").toLocaleDateString("pt-BR", { month: "short", year: "2-digit" })}
                </button>
              ))}
            </div>

            <div className="flex gap-3">
              <button
                onClick={() => setSelectedMonths(new Set(availableMonths))}
                className="flex-1 py-2.5 rounded-xl text-xs font-black text-gray-500 border border-gray-200 hover:bg-gray-50 transition-all"
              >
                Selecionar Todos
              </button>
              <button
                onClick={generateExcel}
                disabled={generating || selectedMonths.size === 0}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-black bg-teal-600 hover:bg-teal-700 text-white transition-all disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {generating ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Gerando...
                  </>
                ) : (
                  <>
                    <ArrowDownTrayIcon className="w-4 h-4" /> Baixar Excel ({selectedMonths.size}{" "}
                    {selectedMonths.size === 1 ? "mês" : "meses"})
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
