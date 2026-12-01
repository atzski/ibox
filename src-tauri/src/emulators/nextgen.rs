//! PS5 et Xbox Series X|S : vérification du PC, réglage « Series S / Series X » de XSEmu, dossiers
//! de données des émulateurs. Voir docs/NEXTGEN.md.
//!
//! Tout ce qui interroge la carte graphique (Direct3D 12, Vulkan) est lent (création d'un
//! périphérique) : calculé une fois, hors du fil principal, puis gardé.

use super::requirements::{Requirement, State};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Carte graphique principale et ce qu'elle sait faire.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuReport {
    pub name: Option<String>,
    /// nvidia | amd | intel | other
    pub vendor: Option<String>,
    pub vram_mb: Option<u64>,
    /// GeForce RTX (VIctory-NVIDIA, Foxhound).
    pub rtx: bool,
    /// Plus haut Shader Model annoncé par Direct3D 12 (« 6.6 »), runtime du système.
    pub shader_model: Option<String>,
    pub mesh_shaders: Option<bool>,
    /// Version Vulkan de la carte (« 1.3 »).
    pub vulkan: Option<String>,
    /// Windows 10 (le Direct3D 12 du système s'y arrête au Shader Model 6.5).
    pub windows10: bool,
}

static GPU: OnceLock<GpuReport> = OnceLock::new();

/// Rapport sur la carte graphique (calculé une fois ; appeler hors du fil principal).
pub fn gpu() -> &'static GpuReport {
    GPU.get_or_init(probe)
}

fn probe() -> GpuReport {
    let hw = crate::smartconfig::hardware::detect();
    let primary = hw.primary_gpu.and_then(|i| hw.gpus.get(i)).or_else(|| hw.gpus.iter().find(|g| !g.software));
    let name = primary.map(|g| g.name.clone());
    let vendor = primary.map(|g| match g.vendor.label() {
        "NVIDIA" => "nvidia",
        "AMD" => "amd",
        "Intel" => "intel",
        _ => "other",
    }
    .to_string());
    let rtx = vendor.as_deref() == Some("nvidia") && name.as_deref().is_some_and(is_rtx);
    let (shader_model, mesh_shaders) = d3d12_caps();
    GpuReport {
        vram_mb: primary.and_then(|g| g.dedicated_vram_mb),
        name,
        vendor,
        rtx,
        shader_model,
        mesh_shaders,
        vulkan: vulkan_version(),
        windows10: windows_build().is_some_and(|b| b < 22000),
    }
}

/// « NVIDIA GeForce RTX 4070 SUPER » oui ; « GTX 1660 », « Quadro P2000 » non. Les cartes
/// professionnelles RTX (« RTX A4000 », « RTX 5000 Ada ») ont aussi les cœurs nécessaires.
pub fn is_rtx(name: &str) -> bool {
    name.to_ascii_uppercase().split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w == "RTX")
}

fn windows_build() -> Option<u32> {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_LOCAL_MACHINE;
        return winreg::RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
            .and_then(|k| k.get_value::<String, _>("CurrentBuildNumber"))
            .ok()
            .and_then(|b| b.trim().parse().ok());
    }
    #[allow(unreachable_code)]
    None
}

/// Shader Model et mesh shaders de la première carte matérielle (Direct3D 12 du système).
#[cfg(windows)]
fn d3d12_caps() -> (Option<String>, Option<bool>) {
    use windows::Win32::Graphics::Direct3D::D3D_FEATURE_LEVEL_11_0;
    use windows::Win32::Graphics::Direct3D12::*;
    use windows::Win32::Graphics::Dxgi::{CreateDXGIFactory1, IDXGIFactory1, DXGI_ADAPTER_FLAG_SOFTWARE};
    unsafe {
        let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else { return (None, None) };
        let mut i = 0;
        while let Ok(adapter) = factory.EnumAdapters1(i) {
            i += 1;
            let Ok(desc) = adapter.GetDesc1() else { continue };
            if desc.Flags & (DXGI_ADAPTER_FLAG_SOFTWARE.0 as u32) != 0 {
                continue;
            }
            let mut device: Option<ID3D12Device> = None;
            if D3D12CreateDevice(&adapter, D3D_FEATURE_LEVEL_11_0, &mut device).is_err() {
                continue;
            }
            let Some(device) = device else { continue };
            // le plus haut modèle demandé doit être connu du runtime : on descend jusqu'à un accepté
            let mut sm = None;
            for wanted in [D3D_SHADER_MODEL_6_8, D3D_SHADER_MODEL_6_7, D3D_SHADER_MODEL_6_6, D3D_SHADER_MODEL_6_5, D3D_SHADER_MODEL_6_0] {
                let mut data = D3D12_FEATURE_DATA_SHADER_MODEL { HighestShaderModel: wanted };
                let ok = device
                    .CheckFeatureSupport(D3D12_FEATURE_SHADER_MODEL, &mut data as *mut _ as *mut _, std::mem::size_of::<D3D12_FEATURE_DATA_SHADER_MODEL>() as u32)
                    .is_ok();
                if ok {
                    let v = data.HighestShaderModel.0 as u32;
                    sm = Some(format!("{}.{}", v >> 4, v & 0xF));
                    break;
                }
            }
            let mut o7 = D3D12_FEATURE_DATA_D3D12_OPTIONS7::default();
            let mesh = device
                .CheckFeatureSupport(D3D12_FEATURE_D3D12_OPTIONS7, &mut o7 as *mut _ as *mut _, std::mem::size_of::<D3D12_FEATURE_DATA_D3D12_OPTIONS7>() as u32)
                .ok()
                .map(|_| o7.MeshShaderTier != D3D12_MESH_SHADER_TIER_NOT_SUPPORTED);
            return (sm, mesh);
        }
    }
    (None, None)
}

#[cfg(not(windows))]
fn d3d12_caps() -> (Option<String>, Option<bool>) {
    (None, None)
}

// ——— Vulkan : version de la carte, par le chargeur du système ———

#[repr(C)]
struct VkApplicationInfo {
    s_type: u32,
    p_next: *const std::ffi::c_void,
    app_name: *const std::ffi::c_char,
    app_version: u32,
    engine_name: *const std::ffi::c_char,
    engine_version: u32,
    api_version: u32,
}

#[repr(C)]
struct VkInstanceCreateInfo {
    s_type: u32,
    p_next: *const std::ffi::c_void,
    flags: u32,
    app_info: *const VkApplicationInfo,
    layer_count: u32,
    layers: *const *const std::ffi::c_char,
    extension_count: u32,
    extensions: *const *const std::ffi::c_char,
}

type GetInstanceProcAddr = unsafe extern "system" fn(usize, *const std::ffi::c_char) -> Option<unsafe extern "system" fn()>;
type CreateInstance = unsafe extern "system" fn(*const VkInstanceCreateInfo, *const std::ffi::c_void, *mut usize) -> i32;
type EnumeratePhysicalDevices = unsafe extern "system" fn(usize, *mut u32, *mut usize) -> i32;
type GetPhysicalDeviceProperties = unsafe extern "system" fn(usize, *mut u8);
type DestroyInstance = unsafe extern "system" fn(usize, *const std::ffi::c_void);

/// Plus haute version Vulkan parmi les cartes (« 1.3 »), None si le chargeur manque ou échoue.
fn vulkan_version() -> Option<String> {
    let get = load_vulkan()?;
    unsafe {
        let create: CreateInstance = std::mem::transmute(get(0, c"vkCreateInstance".as_ptr())?);
        let app = VkApplicationInfo { s_type: 0, p_next: std::ptr::null(), app_name: c"iBox".as_ptr(), app_version: 1, engine_name: std::ptr::null(), engine_version: 0, api_version: 1 << 22 };
        let info = VkInstanceCreateInfo { s_type: 1, p_next: std::ptr::null(), flags: 0, app_info: &app, layer_count: 0, layers: std::ptr::null(), extension_count: 0, extensions: std::ptr::null() };
        let mut instance: usize = 0;
        if create(&info, std::ptr::null(), &mut instance) != 0 || instance == 0 {
            return None;
        }
        let enumerate: Option<EnumeratePhysicalDevices> = get(instance, c"vkEnumeratePhysicalDevices".as_ptr()).map(|f| std::mem::transmute(f));
        let props: Option<GetPhysicalDeviceProperties> = get(instance, c"vkGetPhysicalDeviceProperties".as_ptr()).map(|f| std::mem::transmute(f));
        let destroy: Option<DestroyInstance> = get(instance, c"vkDestroyInstance".as_ptr()).map(|f| std::mem::transmute(f));
        let mut best: Option<u32> = None;
        if let (Some(enumerate), Some(props)) = (enumerate, props) {
            let mut count = 0u32;
            if enumerate(instance, &mut count, std::ptr::null_mut()) == 0 && count > 0 {
                let count = count.min(16);
                let mut devices = vec![0usize; count as usize];
                let mut n = count;
                if enumerate(instance, &mut n, devices.as_mut_ptr()) >= 0 {
                    for d in devices.iter().take(n as usize).filter(|d| **d != 0) {
                        // VkPhysicalDeviceProperties fait ~820 octets : tampon large et aligné
                        let mut buf = vec![0u64; 1024];
                        props(*d, buf.as_mut_ptr() as *mut u8);
                        let api = buf[0] as u32;
                        best = Some(best.map_or(api, |b| b.max(api)));
                    }
                }
            }
        }
        if let Some(destroy) = destroy {
            destroy(instance, std::ptr::null());
        }
        best.map(|v| format!("{}.{}", (v >> 22) & 0x7F, (v >> 12) & 0x3FF))
    }
}

#[cfg(windows)]
fn load_vulkan() -> Option<GetInstanceProcAddr> {
    use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    let name: Vec<u16> = "vulkan-1.dll\0".encode_utf16().collect();
    unsafe {
        let module = LoadLibraryW(name.as_ptr());
        if module.is_null() {
            return None;
        }
        GetProcAddress(module, c"vkGetInstanceProcAddr".as_ptr() as *const u8).map(|f| std::mem::transmute(f))
    }
}

#[cfg(all(unix, not(target_os = "android")))]
fn load_vulkan() -> Option<GetInstanceProcAddr> {
    unsafe {
        let module = libc::dlopen(c"libvulkan.so.1".as_ptr(), libc::RTLD_NOW | libc::RTLD_LOCAL);
        if module.is_null() {
            return None;
        }
        let f = libc::dlsym(module, c"vkGetInstanceProcAddr".as_ptr());
        (!f.is_null()).then(|| std::mem::transmute::<*mut libc::c_void, GetInstanceProcAddr>(f))
    }
}

#[cfg(target_os = "android")]
fn load_vulkan() -> Option<GetInstanceProcAddr> {
    None
}

/// « 1.3 » ≥ « 1.3 » ?
pub fn version_at_least(v: &str, major: u32, minor: u32) -> bool {
    let mut it = v.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    let (a, b) = (it.next().unwrap_or(0), it.next().unwrap_or(0));
    (a, b) >= (major, minor)
}

// ——— Prérequis ———

fn system32(file: &str) -> bool {
    std::env::var("SystemRoot").is_ok_and(|r| Path::new(&r).join("System32").join(file).is_file())
}

/// Dossier racine des données de XCL (XSEmu) : `XCL_DATA_ROOT`, sinon `%LOCALAPPDATA%\XCL`.
pub fn xcl_data_root() -> Option<PathBuf> {
    if let Some(r) = std::env::var_os("XCL_DATA_ROOT").filter(|r| !r.is_empty()) {
        return Some(PathBuf::from(r));
    }
    std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("XCL"))
}

/// Dossier où iBox range le fichier BCPack fourni par l'utilisateur (facultatif).
pub fn bcpack_dir() -> Option<PathBuf> {
    xcl_data_root().map(|r| r.join("iBox").join("bcpack"))
}

/// Fichier BCPack déposé par l'utilisateur, s'il y en a un.
pub fn bcpack_file() -> Option<PathBuf> {
    fs::read_dir(bcpack_dir()?).ok()?.flatten().map(|e| e.path()).find(|p| p.is_file())
}

/// Agility SDK (Windows 10) : `D3D12Core.dll` dans `D3D12\` à côté de XSEmu, dans
/// `%LOCALAPPDATA%\XCL\D3D12\` ou dans `XCL_D3D12_DIR`.
fn agility_present(xsemu_dir: Option<&Path>) -> bool {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(d) = xsemu_dir {
        dirs.push(d.join("D3D12"));
    }
    if let Some(l) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(PathBuf::from(l).join("XCL").join("D3D12"));
    }
    if let Some(d) = std::env::var_os("XCL_D3D12_DIR") {
        dirs.push(PathBuf::from(d));
    }
    dirs.iter().any(|d| d.join("D3D12Core.dll").is_file())
}

/// DXC (`dxcompiler.dll` et `dxil.dll`) : livré dans le zip de XSEmu ; sinon kit Windows ou
/// `XCL_DXC_DIR`.
fn dxc_present(xsemu_dir: Option<&Path>) -> Option<bool> {
    let has = |d: &Path| d.join("dxcompiler.dll").is_file() && d.join("dxil.dll").is_file();
    if xsemu_dir.is_some_and(has) || std::env::var_os("XCL_DXC_DIR").is_some_and(|d| has(Path::new(&d))) {
        return Some(true);
    }
    let kits = std::env::var_os("ProgramFiles(x86)").map(|p| PathBuf::from(p).join(r"Windows Kits\10\bin"));
    if kits.and_then(|k| fs::read_dir(k).ok()).is_some_and(|rd| rd.flatten().any(|e| has(&e.path().join("x64")))) {
        return Some(true);
    }
    // XSEmu pas encore installé : on ne sait pas
    xsemu_dir.map(|_| false)
}

pub const XSEMU_REQUIREMENTS: &str = "https://github.com/zortos293/XSEmu#requirements";
pub const KYTY_README: &str = "https://github.com/KytyPS5/KytyPS5#readme";
pub const GAMING_SERVICES: &str = "https://apps.microsoft.com/detail/9mwpm2cqnlhn";
pub const AGILITY_SDK: &str = "https://devblogs.microsoft.com/directx/directx12agility/";

fn req(id: &'static str, kind: &'static str, state: State, required: bool, link: Option<&'static str>) -> Requirement {
    Requirement { id, kind, state, required, folder: None, importable: false, link }
}

/// PS5 : carte Vulkan 1.3 (KytyPS5, SharpEmu). Jamais bloquant : un avertissement si la carte
/// n'y arrive pas, rien si la vérification est impossible.
pub fn ps5_requirements(gpu: &GpuReport) -> Vec<Requirement> {
    let state = match gpu.vulkan.as_deref() {
        Some(v) if version_at_least(v, 1, 3) => State::Ok,
        Some(_) => State::Missing,
        None => State::Unknown,
    };
    vec![req("vulkan13", "gpu", state, false, Some(KYTY_README))]
}

/// Xbox Series (XSEmu) : carte, composants Windows, fichier BCPack facultatif.
pub fn xbox_requirements(gpu: &GpuReport, xsemu_dir: Option<&Path>) -> Vec<Requirement> {
    if !cfg!(windows) {
        return Vec::new();
    }
    // Windows 10 : le runtime du système plafonne à 6.5 ; la carte suffit si elle a les mesh
    // shaders, le reste vient de l'Agility SDK (prérequis à part)
    let sm_ok = |sm: &str| version_at_least(sm, 6, 6) || (gpu.windows10 && version_at_least(sm, 6, 5));
    let gpu_state = match (gpu.shader_model.as_deref(), gpu.mesh_shaders) {
        (Some(sm), Some(mesh)) => if sm_ok(sm) && mesh { State::Ok } else { State::Missing },
        _ => State::Unknown,
    };
    let mut out = vec![
        req("xbox-gpu", "gpu", gpu_state, true, Some(XSEMU_REQUIREMENTS)),
        req("gaming-services", "runtime", if system32("xgameruntime.dll") { State::Ok } else { State::Missing }, false, Some(GAMING_SERVICES)),
        req(
            "dxc",
            "runtime",
            match dxc_present(xsemu_dir) {
                Some(true) => State::Ok,
                Some(false) => State::Missing,
                None => State::Unknown,
            },
            true,
            Some(XSEMU_REQUIREMENTS),
        ),
    ];
    if gpu.windows10 {
        out.push(req("agility-sdk", "runtime", if agility_present(xsemu_dir) { State::Ok } else { State::Missing }, true, Some(AGILITY_SDK)));
    }
    out.push(Requirement {
        id: "bcpack",
        kind: "bios",
        state: if bcpack_file().is_some() { State::Ok } else { State::Missing },
        required: false,
        folder: bcpack_dir().map(|d| d.to_string_lossy().to_string()),
        importable: true,
        link: Some(XSEMU_REQUIREMENTS),
    });
    out
}

/// Message clair avant le lancement si un prérequis bloquant manque (None : on peut lancer).
pub fn blocking_message(platform: &str, profile: &str, xsemu_dir: Option<&Path>) -> Option<String> {
    if platform != "xboxseries" || profile != "xsemu" {
        return None;
    }
    let reqs = xbox_requirements(gpu(), xsemu_dir);
    let missing: Vec<&str> = reqs.iter().filter(|r| r.required && r.state == State::Missing).map(|r| r.id).collect();
    if missing.is_empty() {
        return None;
    }
    let text = missing
        .iter()
        .map(|id| match *id {
            "xbox-gpu" => "une carte graphique Direct3D 12 avec le Shader Model 6.6 et les mesh shaders (environ RTX 20 ou RX 6000 et plus récentes)",
            "dxc" => "le compilateur de shaders DXC (réinstallez XSEmu depuis la fiche de la console)",
            "agility-sdk" => "l'Agility SDK de Direct3D 12 sous Windows 10 (voir la fiche de la console)",
            _ => "un composant",
        })
        .collect::<Vec<_>>()
        .join(", ");
    Some(format!("XSEmu ne peut pas lancer ce jeu sur ce PC : il manque {text}."))
}

// ——— XSEmu : dossier de données du jeu, xcl.toml ———

/// Nom du dossier de données de XCL pour un jeu (même règle que `launcher.rs` de XSEmu) :
/// `Identity Name` de `MicrosoftGame.config`, sinon nom du dossier, caractères autres que
/// lettres, chiffres, `.`, `_`, `-` remplacés.
pub fn xcl_title_name(marker: &Path) -> Option<String> {
    let dir = marker.parent()?;
    let identity = crate::scanner::folder_game::read_game_config(marker).and_then(|c| c.identity);
    let raw = identity.or_else(|| dir.file_name().map(|n| n.to_string_lossy().to_string()))?;
    let t: String = raw.chars().map(|c| if c.is_alphanumeric() || "._-".contains(c) { c } else { '_' }).collect();
    Some(if t.is_empty() { "title".into() } else { t })
}

pub fn xcl_title_dir(marker: &Path) -> Option<PathBuf> {
    Some(xcl_data_root()?.join(xcl_title_name(marker)?))
}

/// Profil par défaut : Series X, sauf carte de moins de 8 Go de mémoire vidéo (le profil Series X
/// réserve 10 Go de mémoire « GPU » côté console ; une carte de 6 à 8 Go sature la première).
pub fn default_series_s(vram_mb: Option<u64>) -> bool {
    vram_mb.is_some_and(|v| v < 8 * 1024 - 256)
}

/// `device_type` lu dans un `xcl.toml` (true : Series S).
pub fn parse_device(toml: &str) -> Option<bool> {
    toml.lines().map(str::trim).filter(|l| !l.starts_with('#')).find_map(|l| {
        let (k, v) = l.split_once('=')?;
        (k.trim() == "device_type").then(|| {
            let v = v.trim().trim_matches(|c| c == '"' || c == '\'').to_ascii_lowercase();
            v == "lockhart" || v == "series s"
        })
    })
}

/// Réécrit (ou ajoute) la ligne `device_type` sans toucher au reste du fichier.
pub fn with_device(toml: &str, series_s: bool) -> String {
    let line = format!("device_type = \"{}\"", if series_s { "lockhart" } else { "anaconda" });
    let mut found = false;
    let mut out: Vec<String> = toml
        .lines()
        .map(|l| {
            let t = l.trim_start();
            if !found && !t.starts_with('#') && t.split_once('=').is_some_and(|(k, _)| k.trim() == "device_type") {
                found = true;
                line.clone()
            } else {
                l.to_string()
            }
        })
        .collect();
    if !found {
        out.insert(0, line);
    }
    let mut s = out.join("\n");
    s.push('\n');
    s
}

/// Profil choisi pour un jeu (None : pas encore lancé, profil par défaut).
pub fn device_of(marker: &Path) -> Option<bool> {
    let dir = xcl_title_dir(marker)?;
    parse_device(&fs::read_to_string(dir.join("xcl.toml")).ok()?)
}

pub fn set_device(marker: &Path, series_s: bool) -> Result<(), String> {
    let dir = xcl_title_dir(marker).ok_or("dossier de données de XSEmu introuvable")?;
    fs::create_dir_all(&dir).map_err(|e| super::download::disk_message(&e))?;
    let path = dir.join("xcl.toml");
    let current = fs::read_to_string(&path).unwrap_or_default();
    fs::write(&path, with_device(&current, series_s)).map_err(|e| super::download::disk_message(&e))
}

/// Avant un lancement XSEmu : profil par défaut écrit s'il n'y en a pas encore.
pub fn prepare_xsemu(marker: &Path) {
    if device_of(marker).is_none() {
        let _ = set_device(marker, default_series_s(gpu().vram_mb));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cartes_rtx() {
        assert!(is_rtx("NVIDIA GeForce RTX 4070 SUPER"));
        assert!(is_rtx("NVIDIA RTX A4000"));
        assert!(!is_rtx("NVIDIA GeForce GTX 1660 Ti"));
        assert!(!is_rtx("AMD Radeon RX 7900 XTX"));
        assert!(!is_rtx("NVIDIA GeForce RTX4090"), "nom collé : mot entier seulement");
    }

    #[test]
    fn versions() {
        assert!(version_at_least("1.3", 1, 3));
        assert!(version_at_least("1.4", 1, 3));
        assert!(!version_at_least("1.2", 1, 3));
        assert!(version_at_least("6.6", 6, 6));
        assert!(!version_at_least("6.5", 6, 6));
    }

    #[test]
    fn prerequis_ps5_jamais_bloquants() {
        let mut g = GpuReport::default();
        assert_eq!(ps5_requirements(&g)[0].state, State::Unknown);
        g.vulkan = Some("1.2".into());
        let r = &ps5_requirements(&g)[0];
        assert_eq!((r.state, r.required), (State::Missing, false));
        g.vulkan = Some("1.3".into());
        assert_eq!(ps5_requirements(&g)[0].state, State::Ok);
    }

    #[cfg(windows)]
    #[test]
    fn prerequis_xbox() {
        let t = tempfile::tempdir().unwrap();
        let g = GpuReport { shader_model: Some("6.7".into()), mesh_shaders: Some(true), ..Default::default() };
        let r = xbox_requirements(&g, Some(t.path()));
        let state = |id: &str| r.iter().find(|x| x.id == id).map(|x| x.state);
        assert_eq!(state("xbox-gpu"), Some(State::Ok));
        assert_eq!(state("agility-sdk"), None, "Windows 11 : pas d'Agility SDK");
        let bc = r.iter().find(|x| x.id == "bcpack").unwrap();
        assert!(!bc.required && bc.importable);
        // DXC livré avec XSEmu
        fs::write(t.path().join("dxcompiler.dll"), b"x").unwrap();
        fs::write(t.path().join("dxil.dll"), b"x").unwrap();
        assert_eq!(xbox_requirements(&g, Some(t.path())).iter().find(|x| x.id == "dxc").unwrap().state, State::Ok);
        // carte sans mesh shaders : bloquant ; Windows 10 : SM 6.5 suffit, Agility demandé
        let old = GpuReport { shader_model: Some("6.6".into()), mesh_shaders: Some(false), ..Default::default() };
        assert_eq!(xbox_requirements(&old, None)[0].state, State::Missing);
        let w10 = GpuReport { shader_model: Some("6.5".into()), mesh_shaders: Some(true), windows10: true, ..Default::default() };
        let r = xbox_requirements(&w10, None);
        assert_eq!(r[0].state, State::Ok);
        assert!(r.iter().any(|x| x.id == "agility-sdk" && x.required));
    }

    #[test]
    fn profil_series_s_ou_x() {
        assert!(default_series_s(Some(6 * 1024)));
        assert!(!default_series_s(Some(8 * 1024)));
        assert!(!default_series_s(Some(12 * 1024)));
        assert!(!default_series_s(None), "carte inconnue : Series X, le défaut de XSEmu");
        assert_eq!(parse_device("device_type = \"lockhart\"\n"), Some(true));
        assert_eq!(parse_device("# device_type = \"lockhart\"\ndevice_type = 'anaconda'"), Some(false));
        assert_eq!(parse_device("exe = \"a.exe\""), None);
        let toml = "# réglages\nexe = \"game.exe\"\ndevice_type = \"anaconda\"\n[shader]\nx = 1\n";
        let s = with_device(toml, true);
        assert_eq!(parse_device(&s), Some(true));
        assert!(s.contains("exe = \"game.exe\"") && s.contains("[shader]") && s.contains("# réglages"));
        assert_eq!(s.matches("device_type").count(), 1);
        let added = with_device("exe = \"a.exe\"\n", false);
        assert!(added.starts_with("device_type = \"anaconda\""), "avant toute section");
    }

    #[test]
    fn nom_du_dossier_de_donnees_xcl() {
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("Mon jeu (Series)");
        fs::create_dir_all(&dir).unwrap();
        let marker = dir.join("MicrosoftGame.config");
        fs::write(&marker, r#"<Game><Identity Name="Contoso.Test Game"/><Executable Name="g.exe" TargetDeviceFamily="Scarlett"/></Game>"#).unwrap();
        assert_eq!(xcl_title_name(&marker).as_deref(), Some("Contoso.Test_Game"));
        fs::write(&marker, r#"<Game><Executable Name="g.exe" TargetDeviceFamily="Scarlett"/></Game>"#).unwrap();
        assert_eq!(xcl_title_name(&marker).as_deref(), Some("Mon_jeu__Series_"));
    }
}
