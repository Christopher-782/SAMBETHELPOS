"use strict";

const ExcelJS = require("exceljs");
const JSZip = require("jszip");
const { Readable } = require("node:stream");
const { getSupabaseAdmin, throwIfSupabaseError } = require("../config/supabase");
const { getAppUserById } = require("../services/supabaseUserService");
const { PERMISSIONS, hasPermission } = require("../constants/permissions");
const {
  PRODUCT_UNITS, apiError, compactUuid, num, mapUser, mapLocation,
  locationScope, fetchUsersByIds,
} = require("../utils/supabaseData");

const MAX_IMPORT_ROWS = 2000;
const MAX_EXPORT_PRODUCTS = 50000;
const HEADERS = ["name","sku","barcode1","barcode2","barcode3","barcode4","barcode5","category","brand","description","unit","costPrice","sellingPrice","imageUrl","isActive","initialLocationId","initialQuantity","reorderLevel","maximumStockLevel","uploadNote"];

function normHeader(value){return String(value||"").trim().replace(/[\s_-]+/g,"").toLowerCase();}
function cleanText(value,max=1000,required=false,label="Value"){const out=String(value??"").trim();if(required&&!out)throw apiError(`${label} is required.`);if(out.length>max)throw apiError(`${label} cannot exceed ${max} characters.`);return out;}
function money(value,label){const n=Number(String(value??"").replace(/[₦,\s]/g,""));if(!Number.isFinite(n)||n<0)throw apiError(`${label} must be zero or higher.`);return Math.round(n*10000)/10000;}
function wholeValue(value,label,fallback=0,nullable=false){const raw=String(value??"").trim();if(!raw)return nullable?null:fallback;const n=Number(raw);if(!Number.isInteger(n)||n<0)throw apiError(`${label} must be a whole number that is zero or higher.`);return n;}
function boolValue(value,fallback=true){const raw=String(value??"").trim().toLowerCase();if(!raw)return fallback;if(["true","yes","1","active"].includes(raw))return true;if(["false","no","0","inactive"].includes(raw))return false;throw apiError(`isActive must be TRUE or FALSE, not "${value}".`);}
function cellText(cell){const v=cell?.value;if(v==null)return "";if(v instanceof Date)return v.toISOString().slice(0,10);if(typeof v==="object"){if(v.text!==undefined)return String(v.text);if(v.result!==undefined)return String(v.result);if(v.richText)return v.richText.map(x=>x.text||"").join("");}return String(v);}


async function normaliseSpreadsheetNamespace(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  let changed = false;
  const spreadsheetNamespace = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  await Promise.all(Object.values(zip.files)
    .filter((entry) => !entry.dir && entry.name.endsWith(".xml"))
    .map(async (entry) => {
      let xml = await entry.async("string");
      if (!xml.includes(`xmlns:x="${spreadsheetNamespace}"`) && !/<\/?x:/.test(xml)) return;
      xml = xml
        .replace(`xmlns:x="${spreadsheetNamespace}"`, `xmlns="${spreadsheetNamespace}"`)
        .replace(/<x:/g, "<")
        .replace(/<\/x:/g, "</");
      zip.file(entry.name, xml);
      changed = true;
    }));
  if (!changed) return buffer;
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}

async function loadExcelWorkbook(buffer) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
    return workbook;
  } catch (firstError) {
    try {
      const normalised = await normaliseSpreadsheetNamespace(buffer);
      const retry = new ExcelJS.Workbook();
      await retry.xlsx.load(normalised);
      return retry;
    } catch (retryError) {
      throw apiError(`Unable to read the Excel workbook: ${retryError.message || firstError.message}`);
    }
  }
}

function parseCsv(text){const rows=[];let row=[],field="",quoted=false;for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'&&text[i+1]==='"'){field+='"';i++;}else if(c==='"')quoted=false;else field+=c;}else if(c==='"')quoted=true;else if(c===','){row.push(field);field="";}else if(c==='\n'){row.push(field.replace(/\r$/, ""));rows.push(row);row=[];field="";}else field+=c;}if(field||row.length){row.push(field.replace(/\r$/, ""));rows.push(row);}return rows;}

async function readRows(file){
  if(!file?.buffer?.length)throw apiError("The uploaded file is empty.");
  const extension=String(file.originalname||"").toLowerCase().split(".").pop();
  let matrix=[];
  if(extension==="csv"){
    let text;try{text=file.buffer.toString("utf8");if(text.includes("�"))throw new Error();}catch{text=new TextDecoder("windows-1252").decode(file.buffer);}matrix=parseCsv(text.replace(/^\uFEFF/,""));
  }else{
    const workbook = await loadExcelWorkbook(file.buffer);
    const sheet=workbook.getWorksheet("Products Upload")||workbook.worksheets[0];if(!sheet)throw apiError("The workbook does not contain a worksheet.");
    sheet.eachRow({includeEmpty:false},(r)=>matrix.push(r.values.slice(1).map((_,i)=>cellText(r.getCell(i+1)))));
  }
  const headerIndex=matrix.findIndex(row=>row.some(v=>normHeader(v)==="name")&&row.some(v=>normHeader(v)==="sku"));
  if(headerIndex<0)throw apiError("The import file must contain name and sku headers.");
  const headers=matrix[headerIndex].map(normHeader);const map=new Map(HEADERS.map(h=>[normHeader(h),h]));
  const rows=[];for(let i=headerIndex+1;i<matrix.length;i++){const values=matrix[i];if(!values.some(v=>String(v??"").trim()))continue;const raw={};headers.forEach((h,index)=>{const canonical=map.get(h);if(canonical)raw[canonical]=values[index]??"";});rows.push({rowNumber:i+1,raw});}
  if(rows.length>MAX_IMPORT_ROWS)throw apiError(`A single import may contain at most ${MAX_IMPORT_ROWS} product rows.`);
  return rows;
}

function parseProduct({raw,rowNumber}){
  const name=cleanText(raw.name,150,true,"Product name");const sku=cleanText(raw.sku,80,true,"SKU").toUpperCase();const category=cleanText(raw.category,100)||"Uncategorised";const unit=(cleanText(raw.unit,30)||"piece").toLowerCase();if(!PRODUCT_UNITS.includes(unit))throw apiError(`Unit must be one of: ${PRODUCT_UNITS.join(", ")}.`);
  const costPrice=money(raw.costPrice,"Cost price");const sellingPrice=money(raw.sellingPrice,"Selling price");if(sellingPrice<costPrice)throw apiError("Selling price cannot be lower than cost price.");
  const barcodes=[raw.barcode1,raw.barcode2,raw.barcode3,raw.barcode4,raw.barcode5].map(v=>String(v||"").trim().replace(/\.0$/,"" )).filter(Boolean);const unique=[...new Set(barcodes)];if(unique.some(v=>v.length>100))throw apiError("Every barcode must contain no more than 100 characters.");
  return {rowNumber,name,sku,barcodes:unique,category,brand:cleanText(raw.brand,100),description:cleanText(raw.description,1000),unit,costPrice,sellingPrice,imageUrl:cleanText(raw.imageUrl,1000)||null,isActive:boolValue(raw.isActive,true),initialLocationId:String(raw.initialLocationId||"").trim(),initialQuantity:wholeValue(raw.initialQuantity,"Initial quantity",0),reorderLevel:wholeValue(raw.reorderLevel,"Re-order level",5),maximumStockLevel:wholeValue(raw.maximumStockLevel,"Maximum stock level",0,true),uploadNote:cleanText(raw.uploadNote,500)};
}

function styleHeader(row,color="0B6B3A"){row.font={bold:true,color:{argb:"FFFFFFFF"}};row.fill={type:"pattern",pattern:"solid",fgColor:{argb:`FF${color}`}};row.alignment={vertical:"middle",wrapText:true};}
function autoWidth(sheet,max=34){sheet.columns.forEach(col=>{let width=12;col.eachCell({includeEmpty:true},cell=>{width=Math.max(width,String(cell.value??"").length+2)});col.width=Math.min(width,max);});}

async function downloadImportTemplate(req,res,next){
  try{const scope=await locationScope(req.user);const workbook=new ExcelJS.Workbook();workbook.creator="Supermarket POS";const sheet=workbook.addWorksheet("Products Upload",{views:[{state:"frozen",ySplit:1,xSplit:2}]});sheet.addRow(HEADERS);styleHeader(sheet.getRow(1),"101828");for(let i=0;i<100;i++)sheet.addRow(Array(HEADERS.length).fill(""));[2,3,4,5,6,7,16].forEach(c=>sheet.getColumn(c).numFmt="@");sheet.getColumn(12).numFmt='"₦"#,##0.00';sheet.getColumn(13).numFmt='"₦"#,##0.00';autoWidth(sheet);const ref=workbook.addWorksheet("Reference Lists");ref.addRow(["Supported Units","Active Values"]);styleHeader(ref.getRow(1),"101828");PRODUCT_UNITS.forEach((u,i)=>ref.getCell(i+2,1).value=u);ref.getCell("B2").value="TRUE";ref.getCell("B3").value="FALSE";const loc=workbook.addWorksheet("Locations");loc.addRow(["initialLocationId","locationCode","locationName","locationType","region"]);styleHeader(loc.getRow(1));scope.locations.forEach(l=>loc.addRow([l._id||l.id,l.code,l.name,l.type,l.region]));autoWidth(loc,40);res.setHeader("Content-Type","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");res.setHeader("Content-Disposition",'attachment; filename="SUPERMARKET_POS_Product_Import_Template.xlsx"');res.setHeader("Cache-Control","private, no-store");await workbook.xlsx.write(res);res.end();}catch(error){next(error);}
}

const ACTIVE_IMPORT_STATUSES = new Set(["queued", "validating", "processing", "finalizing"]);
const TERMINAL_IMPORT_STATUSES = new Set(["completed", "completed_with_errors", "failed", "cancelled"]);
const IMPORT_PROGRESS_ROW_INTERVAL = 10;
const IMPORT_PROGRESS_TIME_INTERVAL_MS = 650;
const IMPORT_CONCURRENCY = Math.min(Math.max(Number(process.env.PRODUCT_IMPORT_CONCURRENCY) || 4, 1), 8);
const IMPORT_BUCKET = "product-imports";
const IMPORT_LEASE_SECONDS = Math.max(Number(process.env.PRODUCT_IMPORT_LEASE_SECONDS) || 120, 60);
const activeJobs = new Map();

function chunkArray(values, size = 100) {
  const chunks = [];
  for (let index = 0; index < values.length; index += size) chunks.push(values.slice(index, index + size));
  return chunks;
}

function statusMessage(status) {
  const labels = {
    queued: "Waiting to start", validating: "Validating file", processing: "Importing products",
    finalizing: "Finalizing import", completed: "Completed",
    completed_with_errors: "Completed with errors", failed: "Failed", cancelled: "Cancelled",
  };
  return labels[status] || String(status || "Import");
}

function mapImportRow(row, errors = []) {
  if (!row) return null;
  return {
    _id: row.id, id: row.id, importNumber: row.import_number, fileName: row.file_name,
    fileSizeBytes: Number(row.file_size_bytes) || 0, duplicateMode: row.duplicate_mode,
    status: row.status, stage: row.stage || row.status, stageLabel: statusMessage(row.stage || row.status),
    message: row.message || "", errorMessage: row.error_message || "",
    progressPercent: Math.min(Math.max(Number(row.progress_percent) || 0, 0), 100),
    processedRows: Number(row.processed_rows) || 0, totalRows: Number(row.total_rows) || 0,
    createdCount: Number(row.created_count) || 0, updatedCount: Number(row.updated_count) || 0,
    skippedCount: Number(row.skipped_count) || 0, failedCount: Number(row.failed_count) || 0,
    stockRecordsCreated: Number(row.stock_records_created) || 0,
    durationMilliseconds: Number(row.duration_milliseconds) || 0,
    startedAt: row.started_at || null, completedAt: row.completed_at || null,
    createdById: row.created_by || null, createdAt: row.created_at, updatedAt: row.updated_at,
    retryCount: Number(row.retry_count) || 0, cancellationRequested: Boolean(row.cancellation_requested),
    errors,
  };
}

async function updateImportAudit(importId, patch, label = "Update import progress") {
  const { error } = await getSupabaseAdmin().from("product_imports")
    .update({ ...patch, updated_at: new Date().toISOString() }).eq("id", importId);
  throwIfSupabaseError(error, label);
}

async function runWithConcurrency(rows, concurrency, worker) {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, Math.max(rows.length, 1)) }, async () => {
    while (cursor < rows.length) {
      const index = cursor++;
      await worker(rows[index], index);
    }
  });
  await Promise.all(runners);
}

function safeObjectName(name) {
  return String(name || "products.xlsx").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-160);
}

async function downloadImportFile(objectPath, fileName, mimetype) {
  const { data, error } = await getSupabaseAdmin().storage.from(IMPORT_BUCKET).download(objectPath);
  throwIfSupabaseError(error, "Download queued import file");
  return {
    originalname: fileName,
    mimetype: mimetype || "application/octet-stream",
    buffer: Buffer.from(await data.arrayBuffer()),
  };
}

async function leaseImport(importId, workerId) {
  const { data, error } = await getSupabaseAdmin().rpc("app_claim_product_import", {
    p_import_id: importId, p_worker_id: workerId, p_lease_seconds: IMPORT_LEASE_SECONDS,
  });
  throwIfSupabaseError(error, "Claim product import");
  return data === true;
}

async function heartbeat(importId, workerId) {
  const { data, error } = await getSupabaseAdmin().rpc("app_heartbeat_product_import", {
    p_import_id: importId, p_worker_id: workerId, p_lease_seconds: IMPORT_LEASE_SECONDS,
  });
  throwIfSupabaseError(error, "Renew product import lease");
  if (data !== true) throw apiError("The product import lease was lost.", 409);
}

async function releaseImport(importId, workerId) {
  const { error } = await getSupabaseAdmin().rpc("app_release_product_import", {
    p_import_id: importId, p_worker_id: workerId,
  });
  if (error) console.error("Unable to release product import lease:", error.message);
}

async function writeInvalidRowResult(importId, item, message) {
  const { error } = await getSupabaseAdmin().from("product_import_row_results").upsert({
    import_id: importId, row_number: item.rowNumber,
    sku: String(item.raw?.sku || "").trim().toUpperCase(), name: String(item.raw?.name || "").trim(),
    outcome: "failed", stock_record_created: false, message: String(message || "Invalid row"),
    updated_at: new Date().toISOString(),
  }, { onConflict: "import_id,row_number", ignoreDuplicates: true });
  throwIfSupabaseError(error, "Record invalid import row");
}

async function syncErrorReport(importId) {
  const supabase = getSupabaseAdmin();
  const { error: deleteError } = await supabase.from("product_import_errors").delete().eq("import_id", importId);
  throwIfSupabaseError(deleteError, "Reset import error report");
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("product_import_row_results")
      .select("row_number,sku,name,message").eq("import_id", importId).eq("outcome", "failed")
      .order("row_number").range(from, from + 999);
    throwIfSupabaseError(error, "Load durable import errors");
    if (data?.length) {
      const { error: insertError } = await supabase.from("product_import_errors").insert(data.map((row) => ({
        import_id: importId, row_number: row.row_number, sku: row.sku, name: row.name, message: row.message,
      })));
      throwIfSupabaseError(insertError, "Save import error report");
    }
    if (!data || data.length < 1000) break;
  }
}

async function failBackgroundImport(importId, error, startedAt) {
  const message = error?.message || "The import stopped unexpectedly.";
  try {
    await updateImportAudit(importId, {
      status: "failed", stage: "failed", message, error_message: message,
      completed_at: new Date().toISOString(), duration_milliseconds: Math.max(Date.now() - startedAt, 0),
      lease_owner: null, lease_expires_at: null,
    }, "Mark failed product import");
  } catch (auditError) {
    console.error("Unable to update failed import audit:", auditError);
  }
  console.error("Product import background job failed:", error);
}

async function loadAuthorizedImportActor(actorId, requiredLocationIds = []) {
  const user = await getAppUserById(actorId, { useCache: false });
  if (!user?.isActive) throw apiError("The user who queued this import is no longer active.", 403);
  if (!hasPermission(user, PERMISSIONS.INVENTORY_MANAGE)) throw apiError("The user who queued this import no longer has inventory permission.", 403);
  const scope = await locationScope(user);
  const accessible = new Set(scope.locations.map((location) => String(location._id || location.id)));
  for (const locationId of requiredLocationIds) {
    if (!accessible.has(String(locationId))) {
      throw apiError("The import user no longer has access to every location contained in this file.", 403);
    }
  }
  return { user, scope, accessible };
}

async function runProductImportJob({ importRow, workerId }) {
  const importId = importRow.id;
  const startedAt = Date.now();
  const supabase = getSupabaseAdmin();
  const actor = importRow.created_by;
  const stats = { totalRows: 0, processedRows: 0, createdCount: 0, updatedCount: 0, skippedCount: 0, failedCount: 0, stockRecordsCreated: 0 };
  let lastPersistedRows = 0;
  let lastPersistedAt = 0;

  try {
    const claimed = await leaseImport(importId, workerId);
    if (!claimed) return false;
    const { user, scope, accessible } = await loadAuthorizedImportActor(actor);
    const file = await downloadImportFile(importRow.source_object_path, importRow.file_name, importRow.source_mime_type);

    await updateImportAudit(importId, {
      status: "validating", stage: "validating", progress_percent: 14,
      message: "Reading and validating the stored import file…",
      started_at: importRow.started_at || new Date().toISOString(), error_message: null,
    });

    const source = await readRows(file);
    if (!source.length) throw apiError("The import file does not contain any product rows.");
    stats.totalRows = source.length;
    const fallback = scope.locations.length === 1 ? String(scope.locations[0]._id || scope.locations[0].id) : "";
    const parsed = [];
    let validationFailures = 0;
    const fileSkus = new Set();
    const fileBarcodes = new Map();

    await updateImportAudit(importId, { total_rows: stats.totalRows, progress_percent: 18, message: `Validating ${stats.totalRows.toLocaleString()} product rows…` });
    for (let index = 0; index < source.length; index += 1) {
      const item = source[index];
      try {
        const row = parseProduct(item);
        row.initialLocationId = row.initialLocationId || fallback;
        if (!row.initialLocationId) throw apiError("initialLocationId is required when the user has more than one location.");
        if (!accessible.has(row.initialLocationId)) throw apiError("The selected initial location is not accessible or active.");
        if (fileSkus.has(row.sku)) throw apiError(`SKU ${row.sku} is duplicated inside the file.`);
        fileSkus.add(row.sku);
        for (const barcode of row.barcodes) {
          if (fileBarcodes.has(barcode)) throw apiError(`Barcode ${barcode} is duplicated inside the file.`);
          fileBarcodes.set(barcode, row.rowNumber);
        }
        parsed.push(row);
      } catch (error) {
        await writeInvalidRowResult(importId, item, error.message);
        validationFailures += 1;
      }
      if ((index + 1) % 200 === 0 || index + 1 === source.length) {
        await heartbeat(importId, workerId);
        await updateImportAudit(importId, {
          progress_percent: Math.min(28, 18 + Math.floor(((index + 1) / source.length) * 10)),
          message: `Validated ${(index + 1).toLocaleString()} of ${source.length.toLocaleString()} rows…`,
        });
      }
    }

    const requiredLocationIds = [...new Set(parsed.map((row) => row.initialLocationId))];
    await loadAuthorizedImportActor(actor, requiredLocationIds);
    stats.failedCount = validationFailures;
    stats.processedRows = validationFailures;
    await updateImportAudit(importId, { status: "processing", stage: "processing", progress_percent: 30, processed_rows: stats.processedRows, failed_count: stats.failedCount, message: `Importing ${parsed.length.toLocaleString()} valid product rows…` });

    async function persist(force = false) {
      const now = Date.now();
      if (!force && stats.processedRows - lastPersistedRows < IMPORT_PROGRESS_ROW_INTERVAL && now - lastPersistedAt < IMPORT_PROGRESS_TIME_INTERVAL_MS) return;
      const { data: cancellation } = await supabase.from("product_imports").select("cancellation_requested").eq("id", importId).single();
      if (cancellation?.cancellation_requested) throw apiError("Import cancelled by user.", 409);
      await loadAuthorizedImportActor(actor, requiredLocationIds);
      await heartbeat(importId, workerId);
      await updateImportAudit(importId, {
        status: "processing", stage: "processing",
        progress_percent: Math.min(94, 30 + Math.floor((stats.processedRows / Math.max(stats.totalRows, 1)) * 64)),
        processed_rows: stats.processedRows, created_count: stats.createdCount,
        updated_count: stats.updatedCount, skipped_count: stats.skippedCount,
        failed_count: stats.failedCount, stock_records_created: stats.stockRecordsCreated,
        message: `Processed ${stats.processedRows.toLocaleString()} of ${stats.totalRows.toLocaleString()} rows…`,
      });
      lastPersistedRows = stats.processedRows;
      lastPersistedAt = now;
    }

    await runWithConcurrency(parsed, IMPORT_CONCURRENCY, async (row) => {
      const { data, error } = await supabase.rpc("app_import_product_row", {
        p_import_id: importId, p_row: row, p_duplicate_mode: importRow.duplicate_mode,
        p_actor_id: actor, p_import_number: importRow.import_number,
      });
      throwIfSupabaseError(error, "Import product row");
      const outcome = data?.outcome || "failed";
      if (outcome === "created") stats.createdCount += 1;
      else if (outcome === "updated") stats.updatedCount += 1;
      else if (outcome === "skipped") stats.skippedCount += 1;
      else stats.failedCount += 1;
      if (data?.stockRecordCreated) stats.stockRecordsCreated += 1;
      stats.processedRows += 1;
      await persist(false);
    });

    const { data: resultRows, error: resultError } = await supabase.from("product_import_row_results")
      .select("outcome,stock_record_created").eq("import_id", importId).limit(MAX_IMPORT_ROWS + 50);
    throwIfSupabaseError(resultError, "Reconcile import results");
    stats.processedRows = resultRows?.length || 0;
    stats.createdCount = resultRows?.filter((r) => r.outcome === "created").length || 0;
    stats.updatedCount = resultRows?.filter((r) => r.outcome === "updated").length || 0;
    stats.skippedCount = resultRows?.filter((r) => r.outcome === "skipped").length || 0;
    stats.failedCount = resultRows?.filter((r) => r.outcome === "failed").length || 0;
    stats.stockRecordsCreated = resultRows?.filter((r) => r.stock_record_created).length || 0;
    await persist(true);

    await updateImportAudit(importId, { status: "finalizing", stage: "finalizing", progress_percent: 96, message: "Finalizing the durable import and error report…" });
    await syncErrorReport(importId);
    const finalStatus = stats.failedCount ? "completed_with_errors" : "completed";
    await updateImportAudit(importId, {
      status: finalStatus, stage: finalStatus, progress_percent: 100,
      processed_rows: stats.processedRows, total_rows: stats.totalRows,
      created_count: stats.createdCount, updated_count: stats.updatedCount,
      skipped_count: stats.skippedCount, failed_count: stats.failedCount,
      stock_records_created: stats.stockRecordsCreated,
      message: stats.failedCount ? `Import completed with ${stats.failedCount.toLocaleString()} row error${stats.failedCount === 1 ? "" : "s"}.` : "Product import completed successfully.",
      error_message: null, completed_at: new Date().toISOString(),
      duration_milliseconds: Math.max(Date.now() - startedAt, 0), lease_owner: null, lease_expires_at: null,
    });
    return true;
  } catch (error) {
    if (error.status === 409 && /cancelled/i.test(error.message || "")) {
      await updateImportAudit(importId, { status: "cancelled", stage: "cancelled", progress_percent: 100, message: "Import cancelled.", completed_at: new Date().toISOString(), lease_owner: null, lease_expires_at: null });
    } else {
      await failBackgroundImport(importId, error, startedAt);
    }
    return false;
  } finally {
    await releaseImport(importId, workerId);
    activeJobs.delete(importId);
  }
}

function startImportJob(importRow) {
  if (!importRow?.id || activeJobs.has(importRow.id)) return activeJobs.get(importRow?.id) || null;
  const workerId = `${require("node:os").hostname()}:${process.pid}:${require("node:crypto").randomUUID()}`;
  const promise = runProductImportJob({ importRow, workerId }).catch((error) => console.error("Unhandled durable import worker error:", error));
  activeJobs.set(importRow.id, promise);
  return promise;
}

async function resumePendingProductImports() {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from("product_imports").select("*")
    .in("status", [...ACTIVE_IMPORT_STATUSES]).order("created_at").limit(20);
  throwIfSupabaseError(error, "Load pending product imports");
  for (const row of data || []) startImportJob(row);
  return (data || []).length;
}

async function importProducts(req, res, next) {
  let objectPath = null;
  try {
    if (!req.file) throw apiError("Select an Excel or CSV file to import.");
    const duplicateMode = String(req.body.duplicateMode || "skip").toLowerCase();
    if (!["skip", "update", "reject"].includes(duplicateMode)) throw apiError("Duplicate mode must be skip, update or reject.");
    const actor = req.user.id || req.user._id;
    const importNumber = compactUuid("IMP");
    objectPath = `${actor}/${importNumber}/${safeObjectName(req.file.originalname)}`;
    const supabase = getSupabaseAdmin();
    const { error: uploadError } = await supabase.storage.from(IMPORT_BUCKET).upload(objectPath, req.file.buffer, {
      contentType: req.file.mimetype || "application/octet-stream", upsert: false,
    });
    throwIfSupabaseError(uploadError, "Store import file");
    const actorSnapshot = {
      id: actor, _id: actor, username: req.user.username, role: req.user.role,
      hasAllLocationAccess: Boolean(req.user.hasAllLocationAccess), locationAccess: req.user.locationAccess || [],
    };
    const { data: importRow, error } = await supabase.from("product_imports").insert({
      import_number: importNumber, file_name: req.file.originalname,
      file_size_bytes: req.file.size || req.file.buffer?.length || 0,
      source_object_path: objectPath, source_mime_type: req.file.mimetype || "application/octet-stream",
      actor_snapshot: actorSnapshot, duplicate_mode: duplicateMode,
      status: "queued", stage: "queued", progress_percent: 12,
      processed_rows: 0, total_rows: 0, message: "Upload stored safely. Waiting for an import worker…", created_by: actor,
    }).select("*").single();
    throwIfSupabaseError(error, "Create import job");
    startImportJob(importRow);
    return res.status(202).json({ success: true, message: "Product import queued. It will resume automatically after a server restart.", data: { job: mapImportRow(importRow) } });
  } catch (error) {
    if (objectPath) await getSupabaseAdmin().storage.from(IMPORT_BUCKET).remove([objectPath]).catch(() => {});
    return next(error);
  }
}

async function getProductImportStatus(req, res, next) {
  try {
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase.from("product_imports").select("*").eq("id", req.params.importId).maybeSingle();
    throwIfSupabaseError(error, "Load product import status");
    if (!row) throw apiError("The product import job was not found.", 404);
    const userId = String(req.user.id || req.user._id || "");
    if (String(req.user.role || "") !== "director" && String(row.created_by || "") !== userId) throw apiError("You do not have permission to view this import.", 403);
    let errors = [];
    if (TERMINAL_IMPORT_STATUSES.has(row.status) && Number(row.failed_count) > 0) {
      const { data: errorRows, error: loadError } = await supabase.from("product_import_errors")
        .select("row_number,sku,name,message").eq("import_id", row.id).order("row_number").limit(200);
      throwIfSupabaseError(loadError, "Load product import errors");
      errors = (errorRows || []).map((item) => ({ row: item.row_number, sku: item.sku, name: item.name, message: item.message }));
    }
    return res.json({ success: true, data: { job: mapImportRow(row, errors) } });
  } catch (error) { return next(error); }
}

async function listProductImports(req, res, next) {
  try {
    const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 100);
    const supabase = getSupabaseAdmin();
    let query = supabase.from("product_imports").select("*");
    if (String(req.user.role || "") !== "director") query = query.eq("created_by", req.user.id || req.user._id);
    const { data: rows, error } = await query.order("created_at", { ascending: false }).limit(limit);
    throwIfSupabaseError(error, "Load product imports");
    const users = await fetchUsersByIds((rows || []).map((row) => row.created_by));
    return res.json({ success: true, data: { imports: (rows || []).map((row) => ({ ...mapImportRow(row), createdBy: mapUser(users.get(row.created_by)) })) } });
  } catch (error) { return next(error); }
}

async function cancelProductImport(req, res, next) {
  try {
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase.from("product_imports").select("id,created_by,status").eq("id", req.params.importId).maybeSingle();
    throwIfSupabaseError(error, "Load product import");
    if (!row) throw apiError("The product import job was not found.", 404);
    if (String(req.user.role || "") !== "director" && String(row.created_by) !== String(req.user.id || req.user._id)) throw apiError("You do not have permission to cancel this import.", 403);
    if (TERMINAL_IMPORT_STATUSES.has(row.status)) return res.json({ success: true, message: "The import is already complete." });
    const { error: updateError } = await supabase.from("product_imports").update({ cancellation_requested: true, message: "Cancellation requested…" }).eq("id", row.id);
    throwIfSupabaseError(updateError, "Cancel product import");
    return res.json({ success: true, message: "Cancellation requested." });
  } catch (error) { return next(error); }
}

async function downloadProductImportErrors(req, res, next) {
  try {
    const supabase = getSupabaseAdmin();
    const { data: row, error } = await supabase.from("product_imports").select("id,import_number,created_by").eq("id", req.params.importId).maybeSingle();
    throwIfSupabaseError(error, "Load product import");
    if (!row) throw apiError("The product import job was not found.", 404);
    if (String(req.user.role || "") !== "director" && String(row.created_by || "") !== String(req.user.id || req.user._id || "")) throw apiError("You do not have permission to download this import report.", 403);
    const allErrors = [];
    for (let from = 0; ; from += 1000) {
      const { data, error: loadError } = await supabase.from("product_import_errors").select("row_number,sku,name,message").eq("import_id", row.id).order("row_number").range(from, from + 999);
      throwIfSupabaseError(loadError, "Load product import error report");
      allErrors.push(...(data || []));
      if ((data || []).length < 1000) break;
    }
    const content = `\uFEFF${["row,sku,name,error", ...allErrors.map((item) => [item.row_number, item.sku, item.name, item.message].map(csvCell).join(","))].join("\r\n")}`;
    res.setHeader("Content-Type", "text/csv;charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="SUPERMARKET_${row.import_number}_Errors.csv"`);
    return res.send(content);
  } catch (error) { return next(error); }
}
function csvCell(value) {
  const raw = String(value ?? "");
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

async function fetchExport(req) {
  const scope = await locationScope(req.user, req.query.locationId);
  const supabase = getSupabaseAdmin();
  const all = [];

  for (let from = 0; from < MAX_EXPORT_PRODUCTS; from += 1000) {
    let query = supabase
      .from("products")
      .select(
        "id,name,sku,category,brand,description,unit,cost_price,selling_price,image_url,is_active,product_barcodes(barcode,is_primary),stocks!inner(location_id,quantity_in_stock,reserved_quantity,available_quantity,average_cost,reorder_level,maximum_stock_level,location:locations(id,name,code))",
      )
      .in("stocks.location_id", scope.locationIds);

    if (req.query.status === "inactive") query = query.eq("is_active", false);
    else query = query.eq("is_active", true);
    if (req.query.category) query = query.eq("category", req.query.category);
    const q = String(req.query.q || "").trim().replaceAll(",", " ");
    if (q) query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%`);

    const { data, error } = await query.order("name").range(from, from + 999);
    throwIfSupabaseError(error, "Export products");
    all.push(...(data || []));
    if ((data || []).length < 1000) break;
  }

  return all.flatMap((product) =>
    (product.stocks || []).map((stock) => ({
      name: product.name,
      sku: product.sku,
      barcodes: (product.product_barcodes || []).map((b) => b.barcode).join(" | "),
      category: product.category,
      brand: product.brand,
      unit: product.unit,
      costPrice: num(product.cost_price),
      sellingPrice: num(product.selling_price),
      locationId: stock.location_id,
      locationCode: stock.location?.code || "",
      locationName: stock.location?.name || "",
      quantityInStock: num(stock.quantity_in_stock),
      reservedQuantity: num(stock.reserved_quantity),
      availableQuantity: num(stock.available_quantity),
      averageCost: num(stock.average_cost),
      reorderLevel: num(stock.reorder_level),
      maximumStockLevel:
        stock.maximum_stock_level == null ? "" : num(stock.maximum_stock_level),
      isActive: product.is_active,
      description: product.description,
      imageUrl: product.image_url || "",
    })),
  );
}

async function exportProducts(req, res, next) {
  try {
    const rows = await fetchExport(req);
    const format = String(req.query.format || "xlsx").toLowerCase();
    const template = {
      name: "", sku: "", barcodes: "", category: "", brand: "", unit: "",
      costPrice: "", sellingPrice: "", locationId: "", locationCode: "",
      locationName: "", quantityInStock: "", reservedQuantity: "",
      availableQuantity: "", averageCost: "", reorderLevel: "",
      maximumStockLevel: "", isActive: "", description: "", imageUrl: "",
    };
    const headers = Object.keys(rows[0] || template);

    if (format === "csv") {
      const content = `\uFEFF${[
        headers.join(","),
        ...rows.map((row) => headers.map((header) => csvCell(row[header])).join(",")),
      ].join("\r\n")}`;
      res.setHeader("Content-Type", "text/csv;charset=utf-8");
      res.setHeader("Content-Disposition", 'attachment; filename="SUPERMARKET_Products_Export.csv"');
      return res.send(content);
    }

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Products");
    sheet.addRow(headers);
    styleHeader(sheet.getRow(1), "101828");
    rows.forEach((row) => sheet.addRow(headers.map((header) => row[header])));
    autoWidth(sheet, 36);
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", 'attachment; filename="SUPERMARKET_Products_Export.xlsx"');
    await workbook.xlsx.write(res);
    return res.end();
  } catch (error) {
    return next(error);
  }
}

module.exports={downloadImportTemplate,importProducts,getProductImportStatus,downloadProductImportErrors,listProductImports,cancelProductImport,exportProducts,resumePendingProductImports,startImportJob};
