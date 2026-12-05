use crate::error::{KernelError, Result};
use crate::uapi::{ArchiveEntry, CreateReport, ExtractionReport};
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_ENTRIES: usize = 20_000;
const MAX_UNCOMPRESSED: u64 = 512 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Zip,
    TarGz,
    Tar,
    Gz,
    Unknown,
}

fn kind_for(path: &Path) -> Kind {
    let name = path
        .file_name()
        .map(|value| value.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    if name.ends_with(".tar.gz") || name.ends_with(".tgz") {
        Kind::TarGz
    } else if name.ends_with(".tar") {
        Kind::Tar
    } else if name.ends_with(".zip") || name.ends_with(".atlas") {
        Kind::Zip
    } else if name.ends_with(".gz") {
        Kind::Gz
    } else {
        Kind::Unknown
    }
}

fn safe_relative(path: &Path) -> Option<PathBuf> {
    if path.is_absolute() {
        return None;
    }
    let mut output = PathBuf::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => output.push(part),
            Component::CurDir => {}
            _ => return None,
        }
    }
    if output.as_os_str().is_empty() {
        None
    } else {
        Some(output)
    }
}

pub struct ArchiveDriver;

impl ArchiveDriver {
    /// Pack the *contents* of a directory into a ZIP (`.atlas`) with entries
    /// rooted at `/`, not nested under the directory name. Used to build
    /// single-package Atlas repositories on the fly.
    pub fn create_atlas(&self, archive: &Path, source: &Path) -> Result<CreateReport> {
        if !source.is_dir() {
            return Err(KernelError::Invalid(format!(
                "{} is not a directory",
                source.display()
            )));
        }
        if let Some(parent) = archive.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        let archive_abs = archive.canonicalize().unwrap_or_else(|_| archive.to_path_buf());
        let mut files: Vec<(PathBuf, String, u64)> = Vec::new();
        collect_source(source, "", &archive_abs, &mut files)?;
        if files.is_empty() {
            return Err(KernelError::Invalid("nothing to pack".into()));
        }
        create_zip(archive, &files)?;
        let size = fs::metadata(archive)
            .map_err(|error| KernelError::io(archive, error))?
            .len();
        Ok(CreateReport {
            archive: archive.display().to_string(),
            files: files.len() as u64,
            bytes: files.iter().map(|(_, _, size)| *size).sum(),
            size,
        })
    }

    pub fn peek(&self, archive: &Path) -> Result<Vec<ArchiveEntry>> {
        match kind_for(archive) {
            Kind::Zip => peek_zip(archive),
            Kind::TarGz | Kind::Tar => peek_tar(archive),
            Kind::Gz => {
                let size = fs::metadata(archive)
                    .map_err(|error| KernelError::io(archive, error))?
                    .len();
                Ok(vec![ArchiveEntry {
                    name: archive
                        .file_stem()
                        .map(|value| value.to_string_lossy().to_string())
                        .unwrap_or_else(|| "data".into()),
                    size,
                    is_dir: false,
                }])
            }
            Kind::Unknown => Err(KernelError::Unsupported(
                "unknown archive type; expected .zip, .atlas, .tar, .tar.gz, .tgz, or .gz".into(),
            )),
        }
    }

    pub fn extract(&self, archive: &Path, dest: &Path) -> Result<ExtractionReport> {
        match kind_for(archive) {
            Kind::Zip => extract_zip(archive, dest),
            Kind::TarGz | Kind::Tar => extract_tar(archive, dest, kind_for(archive) == Kind::TarGz),
            Kind::Gz => extract_gz(archive, dest),
            Kind::Unknown => Err(KernelError::Unsupported(
                "unknown archive type; expected .zip, .atlas, .tar, .tar.gz, .tgz, or .gz".into(),
            )),
        }
    }

    pub fn create(
        &self,
        archive: &Path,
        sources: &[(PathBuf, String)],
        single_gz: bool,
    ) -> Result<CreateReport> {
        if sources.is_empty() {
            return Err(KernelError::Invalid("no source files given".into()));
        }
        if let Some(parent) = archive.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        let archive_abs = archive
            .canonicalize()
            .unwrap_or_else(|_| archive.to_path_buf());
        let mut files: Vec<(PathBuf, String, u64)> = Vec::new();
        for (source, base_name) in sources {
            collect_source(source, base_name, &archive_abs, &mut files)?;
        }
        if files.is_empty() {
            return Err(KernelError::Invalid("nothing to pack".into()));
        }
        let kind = kind_for(archive);
        match kind {
            Kind::Zip => create_zip(archive, &files)?,
            Kind::TarGz | Kind::Tar => create_tar(archive, &files, kind == Kind::TarGz)?,
            Kind::Gz => {
                if !single_gz || files.len() != 1 {
                    return Err(KernelError::Invalid(
                        ".gz archives accept exactly one file".into(),
                    ));
                }
                create_gz(archive, &files[0].0)?;
            }
            Kind::Unknown => {
                return Err(KernelError::Unsupported(
                    "cannot create this archive type; use .zip, .tar, .tar.gz, .tgz, or .gz".into(),
                ))
            }
        }
        let size = fs::metadata(archive)
            .map_err(|error| KernelError::io(archive, error))?
            .len();
        Ok(CreateReport {
            archive: archive.display().to_string(),
            files: files.len() as u64,
            bytes: files.iter().map(|(_, _, size)| *size).sum(),
            size,
        })
    }
}

fn peek_zip(archive: &Path) -> Result<Vec<ArchiveEntry>> {
    let file = File::open(archive).map_err(|error| KernelError::io(archive, error))?;
    let mut zip = ZipArchive::new(file)
        .map_err(|error| KernelError::Archive(format!("{}: {error}", archive.display())))?;
    let mut output = Vec::with_capacity(zip.len());
    for index in 0..zip.len() {
        let entry = zip
            .by_index(index)
            .map_err(|error| KernelError::Archive(format!("{}: {error}", archive.display())))?;
        output.push(ArchiveEntry {
            name: entry.name().to_string(),
            size: entry.size(),
            is_dir: entry.is_dir(),
        });
    }
    Ok(output)
}

fn peek_tar(archive: &Path) -> Result<Vec<ArchiveEntry>> {
    let file = File::open(archive).map_err(|error| KernelError::io(archive, error))?;
    if kind_for(archive) == Kind::TarGz {
        let decoder = GzDecoder::new(file);
        let mut tar = tar::Archive::new(decoder);
        let mut output = Vec::new();
        for entry in tar
            .entries()
            .map_err(|error| KernelError::Archive(error.to_string()))?
        {
            let entry = entry.map_err(|error| KernelError::Archive(error.to_string()))?;
            output.push(ArchiveEntry {
                name: entry
                    .path()
                    .map(|path| path.display().to_string())
                    .unwrap_or_default(),
                size: entry.size(),
                is_dir: entry.header().entry_type().is_dir(),
            });
        }
        Ok(output)
    } else {
        let mut tar = tar::Archive::new(file);
        let mut output = Vec::new();
        for entry in tar
            .entries()
            .map_err(|error| KernelError::Archive(error.to_string()))?
        {
            let entry = entry.map_err(|error| KernelError::Archive(error.to_string()))?;
            output.push(ArchiveEntry {
                name: entry
                    .path()
                    .map(|path| path.display().to_string())
                    .unwrap_or_default(),
                size: entry.size(),
                is_dir: entry.header().entry_type().is_dir(),
            });
        }
        Ok(output)
    }
}

fn extract_zip(archive: &Path, dest: &Path) -> Result<ExtractionReport> {
    fs::create_dir_all(dest).map_err(|error| KernelError::io(dest, error))?;
    let file = File::open(archive).map_err(|error| KernelError::io(archive, error))?;
    let mut zip = ZipArchive::new(file)
        .map_err(|error| KernelError::Archive(format!("{}: {error}", archive.display())))?;
    if zip.len() > MAX_ENTRIES {
        return Err(KernelError::Archive(format!(
            "archive has {} entries; limit is {MAX_ENTRIES}",
            zip.len()
        )));
    }
    let mut files = 0u64;
    let mut bytes = 0u64;
    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|error| KernelError::Archive(format!("{}: {error}", archive.display())))?;
        let Some(relative) = entry.enclosed_name().map(|path| path.to_path_buf()) else {
            return Err(KernelError::Archive(format!(
                "unsafe archive entry: {}",
                entry.name()
            )));
        };
        if let Some(mode) = entry.unix_mode() {
            let file_type = mode & 0o170000;
            if file_type == 0o120000 {
                return Err(KernelError::Archive(format!(
                    "refusing to extract symlink entry: {}",
                    entry.name()
                )));
            }
        }
        let target = dest.join(&relative);
        if entry.is_dir() {
            fs::create_dir_all(&target).map_err(|error| KernelError::io(&target, error))?;
            continue;
        }
        bytes = bytes.saturating_add(entry.size());
        if bytes > MAX_UNCOMPRESSED {
            return Err(KernelError::Archive(format!(
                "uncompressed archive exceeds {} MiB",
                MAX_UNCOMPRESSED / 1024 / 1024
            )));
        }
        if files as usize >= MAX_ENTRIES {
            return Err(KernelError::Archive("too many files in archive".into()));
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        let mut output = File::create(&target).map_err(|error| KernelError::io(&target, error))?;
        io::copy(&mut entry, &mut output).map_err(|error| KernelError::io(&target, error))?;
        files += 1;
    }
    Ok(ExtractionReport {
        dest: dest.display().to_string(),
        files,
        bytes,
    })
}

fn extract_tar(archive: &Path, dest: &Path, gzip: bool) -> Result<ExtractionReport> {
    fs::create_dir_all(dest).map_err(|error| KernelError::io(dest, error))?;
    let file = File::open(archive).map_err(|error| KernelError::io(archive, error))?;
    let mut files = 0u64;
    let mut bytes = 0u64;
    if gzip {
        let decoder = GzDecoder::new(file);
        let mut tar = tar::Archive::new(decoder);
        extract_tar_entries(&mut tar, dest, &mut files, &mut bytes)?;
    } else {
        let mut tar = tar::Archive::new(file);
        extract_tar_entries(&mut tar, dest, &mut files, &mut bytes)?;
    }
    Ok(ExtractionReport {
        dest: dest.display().to_string(),
        files,
        bytes,
    })
}

fn extract_tar_entries<R: Read>(
    tar: &mut tar::Archive<R>,
    dest: &Path,
    files: &mut u64,
    bytes: &mut u64,
) -> Result<()> {
    for entry in tar
        .entries()
        .map_err(|error| KernelError::Archive(error.to_string()))?
    {
        let mut entry = entry.map_err(|error| KernelError::Archive(error.to_string()))?;
        let entry_type = entry.header().entry_type();
        if !(entry_type.is_file() || entry_type.is_dir()) {
            continue;
        }
        let path = entry
            .path()
            .map_err(|error| KernelError::Archive(error.to_string()))?;
        let Some(relative) = safe_relative(&path) else {
            return Err(KernelError::Archive(format!(
                "unsafe archive entry: {}",
                path.display()
            )));
        };
        let target = dest.join(&relative);
        if entry_type.is_dir() {
            fs::create_dir_all(&target).map_err(|error| KernelError::io(&target, error))?;
            continue;
        }
        *bytes = bytes.saturating_add(entry.size());
        if *bytes > MAX_UNCOMPRESSED {
            return Err(KernelError::Archive(format!(
                "uncompressed archive exceeds {} MiB",
                MAX_UNCOMPRESSED / 1024 / 1024
            )));
        }
        if *files as usize >= MAX_ENTRIES {
            return Err(KernelError::Archive("too many files in archive".into()));
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
        }
        let mut output = File::create(&target).map_err(|error| KernelError::io(&target, error))?;
        io::copy(&mut entry, &mut output).map_err(|error| KernelError::io(&target, error))?;
        *files += 1;
    }
    Ok(())
}

fn extract_gz(archive: &Path, dest: &Path) -> Result<ExtractionReport> {
    let file = File::open(archive).map_err(|error| KernelError::io(archive, error))?;
    let mut decoder = GzDecoder::new(file);
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|error| KernelError::io(parent, error))?;
    }
    let mut output = File::create(dest).map_err(|error| KernelError::io(dest, error))?;
    let bytes = io::copy(&mut decoder, &mut output).map_err(|error| KernelError::io(dest, error))?;
    if bytes > MAX_UNCOMPRESSED {
        return Err(KernelError::Archive("decompressed file is too large".into()));
    }
    Ok(ExtractionReport {
        dest: dest.display().to_string(),
        files: 1,
        bytes,
    })
}

fn collect_source(
    source: &Path,
    base_name: &str,
    archive: &Path,
    output: &mut Vec<(PathBuf, String, u64)>,
) -> Result<()> {
    let metadata = fs::symlink_metadata(source).map_err(|error| KernelError::io(source, error))?;
    if metadata.file_type().is_symlink() {
        return Err(KernelError::Unsupported(format!(
            "refusing to pack symlink {}",
            source.display()
        )));
    }
    if metadata.is_dir() {
        for item in fs::read_dir(source).map_err(|error| KernelError::io(source, error))? {
            let item = item.map_err(|error| KernelError::io(source, error))?;
            let file_name = item.file_name().to_string_lossy().into_owned();
            let name = if base_name.is_empty() {
                file_name
            } else {
                format!("{}/{}", base_name, file_name)
            };
            collect_source(&item.path(), &name, archive, output)?;
        }
    } else {
        if source == archive {
            return Ok(());
        }
        if output.len() >= MAX_ENTRIES {
            return Err(KernelError::Invalid("too many files to pack".into()));
        }
        output.push((source.to_path_buf(), base_name.replace('\\', "/"), metadata.len()));
    }
    Ok(())
}

fn create_zip(archive: &Path, files: &[(PathBuf, String, u64)]) -> Result<()> {
    let file = File::create(archive).map_err(|error| KernelError::io(archive, error))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default()
        .compression_method(CompressionMethod::Deflated)
        .unix_permissions(0o644);
    for (path, name, _) in files {
        zip.start_file(name, options)
            .map_err(|error| KernelError::Archive(error.to_string()))?;
        let mut input = File::open(path).map_err(|error| KernelError::io(path, error))?;
        io::copy(&mut input, &mut zip).map_err(|error| KernelError::io(path, error))?;
    }
    zip.finish()
        .map_err(|error| KernelError::Archive(error.to_string()))?;
    Ok(())
}

fn create_tar(archive: &Path, files: &[(PathBuf, String, u64)], gzip: bool) -> Result<()> {
    let file = File::create(archive).map_err(|error| KernelError::io(archive, error))?;
    if gzip {
        let encoder = GzEncoder::new(file, Compression::default());
        write_tar(encoder, files)?;
    } else {
        write_tar(file, files)?;
    }
    Ok(())
}

fn write_tar<W: Write>(writer: W, files: &[(PathBuf, String, u64)]) -> Result<()> {
    let mut builder = tar::Builder::new(writer);
    for (path, name, size) in files {
        let mut input = File::open(path).map_err(|error| KernelError::io(path, error))?;
        let mut header = tar::Header::new_gnu();
        header.set_size(*size);
        header.set_mode(0o644);
        header.set_mtime(
            fs::metadata(path)
                .ok()
                .and_then(|metadata| metadata.modified().ok())
                .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|duration| duration.as_secs())
                .unwrap_or(0),
        );
        header.set_cksum();
        builder
            .append_data(&mut header, name, &mut input)
            .map_err(|error| KernelError::Archive(error.to_string()))?;
    }
    builder
        .finish()
        .map_err(|error| KernelError::Archive(error.to_string()))?;
    Ok(())
}

fn create_gz(archive: &Path, source: &Path) -> Result<()> {
    let file = File::create(archive).map_err(|error| KernelError::io(archive, error))?;
    let mut encoder = GzEncoder::new(file, Compression::default());
    let mut input = File::open(source).map_err(|error| KernelError::io(source, error))?;
    io::copy(&mut input, &mut encoder).map_err(|error| KernelError::io(source, error))?;
    encoder
        .finish()
        .map_err(|error| KernelError::Archive(error.to_string()))?;
    Ok(())
}
