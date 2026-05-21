import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { AlertCircle, CheckCircle2 } from "lucide-react";

const PRODUCT_CATEGORIES = ["cabello", "barba", "cara", "otros"];
const SERVICE_CATEGORIES = ["cabello", "barba", "cara", "combo"] as const;

type DupBehavior = "update" | "skip";

interface ProductImportRow {
  name: string;
  brand: string | null;
  category: string;
  product_type: string | null;
  price_colones: number | null;
  stock_qty: number;
  low_stock_threshold: number;
  is_active: boolean;
}

interface ServiceImportRow {
  name: string;
  category: string;
  price_colones: number;
  duration_minutes: number | null;
  is_active: boolean;
}

interface ParsedRow<T> {
  index: number;
  raw: Record<string, unknown>;
  value: T | null;
  errors: string[];
}

function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const k of keys) {
    if (k in row && row[k] !== "" && row[k] != null) return row[k];
    const lower = k.toLowerCase();
    for (const rk of Object.keys(row)) {
      if (rk.toLowerCase() === lower && row[rk] !== "" && row[rk] != null) return row[rk];
    }
  }
  return undefined;
}

function toBool(v: unknown, def = true): boolean {
  if (v == null || v === "") return def;
  const s = String(v).trim().toLowerCase();
  return !["0", "false", "no", "inactive", "inactivo"].includes(s);
}

function toNumber(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[^\d.,-]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function ImportCatalogDialog({
  kind,
  open,
  onOpenChange,
  onDone,
}: {
  kind: "products" | "services";
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDone?: () => void;
}) {
  const t = useT();
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [dup, setDup] = useState<DupBehavior>("update");
  const [running, setRunning] = useState(false);

  function reset() {
    setFile(null);
    setRows([]);
  }

  async function handleFile(f: File) {
    setFile(f);
    const buf = await f.arrayBuffer();
    const wb = XLSX.read(buf, { type: "array" });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
    setRows(json);
  }

  const parsed = useMemo(() => {
    if (kind === "products") return parseProducts(rows, t);
    return parseServices(rows, t);
  }, [rows, kind, t]);

  const validCount = parsed.filter((r) => r.errors.length === 0).length;
  const invalidCount = parsed.length - validCount;

  async function apply() {
    if (parsed.length === 0) {
      toast.error(t("import_emptyFile"));
      return;
    }
    setRunning(true);
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    try {
      if (kind === "products") {
        const valid = parsed.filter((r) => r.errors.length === 0) as ParsedRow<ProductImportRow>[];
        for (const r of valid) {
          const v = r.value!;
          const { data: existing } = await supabase
            .from("products")
            .select("id")
            .eq("name", v.name)
            .eq("brand", v.brand ?? "")
            .maybeSingle();
          if (existing?.id) {
            if (dup === "skip") {
              skipped++;
              continue;
            }
            const { error } = await supabase
              .from("products")
              .update({
                category: v.category,
                product_type: v.product_type,
                price_colones: v.price_colones,
                stock_qty: v.stock_qty,
                low_stock_threshold: v.low_stock_threshold,
                is_active: v.is_active,
              } as never)
              .eq("id", existing.id);
            if (error) throw error;
            updated++;
          } else {
            const { error } = await supabase.from("products").insert({
              name: v.name,
              brand: v.brand,
              category: v.category,
              product_type: v.product_type,
              price_colones: v.price_colones,
              stock_qty: v.stock_qty,
              low_stock_threshold: v.low_stock_threshold,
              is_active: v.is_active,
            } as never);
            if (error) throw error;
            inserted++;
          }
        }
      } else {
        const valid = parsed.filter((r) => r.errors.length === 0) as ParsedRow<ServiceImportRow>[];
        const rowFailures: { index: number; message: string }[] = [];
        for (const r of valid) {
          const v = r.value!;
          const rawCategory = pick(r.raw, ["category", "categoria", "categoría"]);
          // eslint-disable-next-line no-console
          console.info("[services-import] row", {
            index: r.index + 1,
            name: v.name,
            categoryReceived: rawCategory,
            categoryNormalized: v.category,
          });
          try {
            const { data: existing } = await supabase
              .from("services")
              .select("id")
              .eq("name", v.name)
              .maybeSingle();
            if (existing?.id) {
              if (dup === "skip") {
                skipped++;
                continue;
              }
              const { error } = await supabase
                .from("services")
                .update({
                  category: v.category,
                  price_colones: v.price_colones,
                  duration_minutes: v.duration_minutes,
                  is_active: v.is_active,
                } as never)
                .eq("id", existing.id);
              if (error) throw error;
              updated++;
            } else {
              const { error } = await supabase.from("services").insert({
                name: v.name,
                category: v.category,
                price_colones: v.price_colones,
                duration_minutes: v.duration_minutes,
                is_active: v.is_active,
              } as never);
              if (error) throw error;
              inserted++;
            }
          } catch (rowErr) {
            const msg = rowErr instanceof Error ? rowErr.message : String(rowErr);
            // eslint-disable-next-line no-console
            console.error("[services-import] row failed", {
              index: r.index + 1,
              name: v.name,
              category: v.category,
              error: msg,
            });
            rowFailures.push({ index: r.index + 1, message: msg });
            skipped++;
          }
        }
        if (rowFailures.length > 0) {
          const preview = rowFailures.slice(0, 3).map((f) => `#${f.index}: ${f.message}`).join(" • ");
          toast.error(`${rowFailures.length} fila(s) fallaron. ${preview}`);
        }
      }

      toast.success(
        t("import_summary")
          .replace("{ins}", String(inserted))
          .replace("{upd}", String(updated))
          .replace("{skip}", String(skipped)),
      );
      onDone?.();
      onOpenChange(false);
      reset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("import_failed"));
    } finally {
      setRunning(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        onOpenChange(o);
        if (!o) reset();
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {kind === "products" ? t("import_titleProducts") : t("import_titleServices")}
          </DialogTitle>
          <DialogDescription>
            {t("import_requiredCols")}:{" "}
            {kind === "products"
              ? "name, brand, category, price_colones, stock_qty, low_stock_threshold, active"
              : "name, category, price_colones, duration_minutes, active"}
            {kind === "services" && (
              <span className="block mt-1 text-xs text-muted-foreground">
                Categorías permitidas: cabello, barba, cara, combo
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="file">{t("import_pickFile")}</Label>
            <Input
              id="file"
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
              }}
            />
          </div>

          <div className="space-y-2">
            <Label>{t("import_duplicateBehavior")}</Label>
            <RadioGroup value={dup} onValueChange={(v) => setDup(v as DupBehavior)} className="flex gap-4">
              <div className="flex items-center gap-2">
                <RadioGroupItem value="update" id="dup-update" />
                <Label htmlFor="dup-update" className="cursor-pointer text-sm font-normal">
                  {t("import_duplicateUpdate")}
                </Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="skip" id="dup-skip" />
                <Label htmlFor="dup-skip" className="cursor-pointer text-sm font-normal">
                  {t("import_duplicateSkip")}
                </Label>
              </div>
            </RadioGroup>
          </div>

          {file && parsed.length > 0 && (
            <>
              <div className="flex gap-2">
                <Badge className="bg-emerald-500/15 text-emerald-400 border-emerald-500/30">
                  <CheckCircle2 className="h-3 w-3 mr-1" />
                  {t("import_validRows")}: {validCount}
                </Badge>
                {invalidCount > 0 && (
                  <Badge className="bg-destructive/15 text-destructive border-destructive/40">
                    <AlertCircle className="h-3 w-3 mr-1" />
                    {t("import_invalidRows")}: {invalidCount}
                  </Badge>
                )}
              </div>

              <div className="border border-border rounded-md max-h-72 overflow-auto">
                <table className="w-full text-xs">
                  <thead className="bg-muted/30 sticky top-0">
                    <tr className="text-left">
                      <th className="px-2 py-1.5 w-8">#</th>
                      <th className="px-2 py-1.5">name</th>
                      {kind === "products" && <th className="px-2 py-1.5">brand</th>}
                      <th className="px-2 py-1.5">category</th>
                      <th className="px-2 py-1.5">price_colones</th>
                      {kind === "products" ? (
                        <>
                          <th className="px-2 py-1.5">stock</th>
                          <th className="px-2 py-1.5">threshold</th>
                        </>
                      ) : (
                        <th className="px-2 py-1.5">duration</th>
                      )}
                      <th className="px-2 py-1.5">errors</th>
                    </tr>
                  </thead>
                  <tbody>
                    {parsed.map((r) => (
                      <tr
                        key={r.index}
                        className={
                          r.errors.length > 0
                            ? "bg-destructive/5 border-b border-border/40"
                            : "border-b border-border/40"
                        }
                      >
                        <td className="px-2 py-1 text-muted-foreground">{r.index + 1}</td>
                        <td className="px-2 py-1">{String(pick(r.raw, ["name"]) ?? "—")}</td>
                        {kind === "products" && (
                          <td className="px-2 py-1">{String(pick(r.raw, ["brand"]) ?? "—")}</td>
                        )}
                        <td className="px-2 py-1">{String(pick(r.raw, ["category"]) ?? "—")}</td>
                        <td className="px-2 py-1">
                          {String(pick(r.raw, ["price_colones", "price"]) ?? "—")}
                        </td>
                        {kind === "products" ? (
                          <>
                            <td className="px-2 py-1">
                              {String(pick(r.raw, ["stock_qty", "stock"]) ?? "0")}
                            </td>
                            <td className="px-2 py-1">
                              {String(pick(r.raw, ["low_stock_threshold", "threshold"]) ?? "3")}
                            </td>
                          </>
                        ) : (
                          <td className="px-2 py-1">
                            {String(pick(r.raw, ["duration_minutes", "duration"]) ?? "—")}
                          </td>
                        )}
                        <td className="px-2 py-1 text-destructive">
                          {r.errors.join(", ") || "✓"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("cancel")}
          </Button>
          <Button onClick={apply} disabled={running || validCount === 0}>
            {running ? t("saving") : `${t("import_apply")} (${validCount})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ----------------------------- Parsers ----------------------------- */

function parseProducts(
  rows: Record<string, unknown>[],
  t: (k: never) => string,
): ParsedRow<ProductImportRow>[] {
  return rows.map((raw, index) => {
    const errors: string[] = [];
    const name = String(pick(raw, ["name", "nombre"]) ?? "").trim();
    if (!name) errors.push(t("import_errorMissing" as never).replace("{field}", "name"));

    const category = String(pick(raw, ["category", "categoria", "categoría"]) ?? "")
      .trim()
      .toLowerCase();
    if (!PRODUCT_CATEGORIES.includes(category)) {
      errors.push(t("import_errorCategory" as never));
    }

    const priceRaw = pick(raw, ["price_colones", "price", "precio"]);
    const price = toNumber(priceRaw);
    if (priceRaw != null && priceRaw !== "" && price === null) {
      errors.push(t("import_errorPrice" as never));
    }

    const stockRaw = pick(raw, ["stock_qty", "stock", "cantidad"]);
    const stock = toNumber(stockRaw) ?? 0;
    if (stockRaw != null && stockRaw !== "" && toNumber(stockRaw) === null) {
      errors.push(t("import_errorStock" as never));
    }

    const thresholdRaw = pick(raw, ["low_stock_threshold", "threshold", "umbral"]);
    const threshold = toNumber(thresholdRaw) ?? 3;

    const value: ProductImportRow | null =
      errors.length === 0
        ? {
            name,
            brand: (String(pick(raw, ["brand", "marca"]) ?? "").trim() || null),
            category,
            product_type: (String(pick(raw, ["product_type", "type", "tipo"]) ?? "").trim() || null),
            price_colones: price,
            stock_qty: Math.max(0, Math.round(stock)),
            low_stock_threshold: Math.max(0, Math.round(threshold)),
            is_active: toBool(pick(raw, ["active", "is_active", "activo"]), true),
          }
        : null;

    return { index, raw, value, errors };
  });
}

function normalizeServiceCategory(input: unknown): string | null {
  const raw = String(input ?? "").trim().toLowerCase();
  if (!raw) return null;
  // strip accents and collapse internal whitespace
  const norm = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
  if (norm.startsWith("cabello") || norm === "pelo" || norm === "corte") return "cabello";
  if (norm.startsWith("barba")) return "barba";
  if (norm.startsWith("cara") || norm === "facial" || norm === "rostro") return "cara";
  if (norm.startsWith("combo") || norm === "paquete" || norm === "otros" || norm === "otro") return "combo";
  if ((SERVICE_CATEGORIES as readonly string[]).includes(norm)) return norm;
  return null;
}

function normalizePrice(input: unknown): number | null {
  if (input == null || input === "") return null;
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  // strip currency symbols, spaces, thousand separators (commas), keep dot as decimal
  const cleaned = String(input)
    .replace(/[₡$\s]/g, "")
    .replace(/,/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function normalizeActive(input: unknown): boolean {
  if (input == null || input === "") return true;
  const s = String(input).trim().toLowerCase();
  if (["true", "1", "yes", "si", "sí", "activo", "active"].includes(s)) return true;
  if (["false", "0", "no", "inactivo", "inactive"].includes(s)) return false;
  return true;
}

function parseServices(
  rows: Record<string, unknown>[],
  t: (k: never) => string,
): ParsedRow<ServiceImportRow>[] {
  return rows.map((raw, index) => {
    const errors: string[] = [];

    // name — REQUIRED
    const name = String(pick(raw, ["name", "nombre"]) ?? "").trim();
    if (!name) errors.push("Falta el campo 'name'");

    // category — REQUIRED, must map to one of the allowed values
    const categoryRaw = pick(raw, ["category", "categoria", "categoría"]);
    const category = normalizeServiceCategory(categoryRaw);
    if (categoryRaw == null || String(categoryRaw).trim() === "") {
      errors.push("Falta el campo 'category'");
    } else if (!category) {
      errors.push(
        `'category' inválido: "${String(categoryRaw)}" (permitidos: cabello, barba, cara, combo)`,
      );
    }

    // price_colones — REQUIRED, must be a valid non-negative number
    const priceRaw = pick(raw, ["price_colones", "price", "precio"]);
    const price = normalizePrice(priceRaw);
    if (priceRaw == null || priceRaw === "") {
      errors.push("Falta 'price_colones'");
    } else if (price === null || price < 0) {
      errors.push(`'price_colones' inválido: "${String(priceRaw)}"`);
    }

    // duration_minutes — accept "duration" or "duration_minutes", default 30
    const durRaw = pick(raw, ["duration_minutes", "duration", "duracion", "duración"]);
    const durParsed = durRaw == null || durRaw === "" ? null : toNumber(durRaw);
    const duration = durParsed != null && durParsed >= 0 ? Math.round(durParsed) : 30;

    // active — default true
    const isActive = normalizeActive(pick(raw, ["active", "is_active", "activo"]));

    const value: ServiceImportRow | null =
      errors.length === 0 && category
        ? {
            name,
            category,
            price_colones: price ?? 0,
            duration_minutes: duration,
            is_active: isActive,
          }
        : null;

    return { index, raw, value, errors };
  });
}
