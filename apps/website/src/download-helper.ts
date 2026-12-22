import { TFunction } from 'i18next';

export type App = "desktop" | "mobile" | "server";

export type Architecture = 'x64' | 'arm64';

export type Platform = "macos" | "windows" | "linux" | "android" | "pikapod" | "docker";

export const version = __RELEASE_VERSION__;

export const GOOGLE_PLAY_URL = "https://play.google.com/store/apps/details?id=org.triliumnotes.trilium";

export interface DownloadInfo {
    recommended?: boolean;
    name: string;
    url?: string;
}

export interface DownloadMatrixEntry {
    title: Record<Architecture, string> | string;
    description: Record<Architecture, string> | string;
    downloads: Record<string, DownloadInfo>;
    helpUrl?: string;
    quickStartTitle?: string;
    quickStartCode?: string;
}

export interface RecommendedDownload {
    architecture: Architecture;
    platform: Platform;
    url: string;
    name: string;
}

type DownloadMatrix = Record<App, { [ P in Platform ]?: DownloadMatrixEntry }>;

// Keep compatibility info inline with https://github.com/electron/electron/blob/main/README.md#platform-support.
export function getDownloadMatrix(t: TFunction<"translation", undefined>): DownloadMatrix {
    return {
        desktop: {
            windows: {
                title: {
                    x64: t("download_helper_desktop_windows.title_x64"),
                    arm64: t("download_helper_desktop_windows.title_arm64")
                },
                description: {
                    x64: t("download_helper_desktop_windows.description_x64"),
                    arm64: t("download_helper_desktop_windows.description_arm64"),
                },
                quickStartTitle: t("download_helper_desktop_windows.quick_start"),
                quickStartCode: "winget install TriliumNext.Notes",
                downloads: {
                    exe: {
                        recommended: true,
                        name: t("download_helper_desktop_windows.download_exe")
                    },
                    zip: {
                        name: t("download_helper_desktop_windows.download_zip")
                    },
                    scoop: {
                        name: t("download_helper_desktop_windows.download_scoop"),
                        url: "https://scoop.sh/#/apps?q=trilium&id=7c08bc3c105b9ee5c00dd4245efdea0f091b8a5c"
                    }
                }
            },
            linux: {
                title: {
                    x64: t("download_helper_desktop_linux.title_x64"),
                    arm64: t("download_helper_desktop_linux.title_arm64")
                },
                description: {
                    x64: t("download_helper_desktop_linux.description_x64"),
                    arm64: t("download_helper_desktop_linux.description_arm64"),
                },
                quickStartTitle: t("download_helper_desktop_linux.quick_start"),
                downloads: {
                    deb: {
                        recommended: true,
                        name: t("download_helper_desktop_linux.download_deb")
                    },
                    rpm: {
                        recommended: true,
                        name: t("download_helper_desktop_linux.download_rpm")
                    },
                    flathub: {
                        recommended: true,
                        name: t("download_helper_desktop_linux.download_flathub"),
                        url: "https://flathub.org/en/apps/org.triliumnotes.Trilium"
                    },
                    AppImage: {
                        name: t("download_helper_desktop_linux.download_appimage")
                    },
                    zip: {
                        name: t("download_helper_desktop_linux.download_zip")
                    },
                    nixpkgs: {
                        name: t("download_helper_desktop_linux.download_nixpkgs"),
                        url: "https://search.nixos.org/packages?query=trilium-desktop"
                    },
                    aur: {
                        name: t("download_helper_desktop_linux.download_aur"),
                        url: "https://aur.archlinux.org/packages/triliumnext-bin"
                    }
                }
            },
            macos: {
                title: {
                    x64: t("download_helper_desktop_macos.title_x64"),
                    arm64: t("download_helper_desktop_macos.title_arm64")
                },
                description: {
                    x64: t("download_helper_desktop_macos.description_x64"),
                    arm64: t("download_helper_desktop_macos.description_arm64"),
                },
                quickStartTitle: t("download_helper_desktop_macos.quick_start"),
                quickStartCode: "brew install --cask trilium-notes",
                downloads: {
                    dmg: {
                        recommended: true,
                        name: t("download_helper_desktop_macos.download_dmg")
                    },
                    homebrew: {
                        name: t("download_helper_desktop_macos.download_homebrew_cask"),
                        url: "https://formulae.brew.sh/cask/trilium-notes#default"
                    },
                    zip: {
                        name: t("download_helper_desktop_macos.download_zip")
                    }
                }
            }
        },
        mobile: {
            android: {
                title: t("download_helper_mobile_android.title"),
                description: t("download_helper_mobile_android.description"),
                helpUrl: "https://docs.triliumnotes.org/user-guide/setup/mobile-frontend",
                downloads: {
                    googlePlay: {
                        recommended: true,
                        name: t("download_helper_mobile_android.download_google_play"),
                        url: GOOGLE_PLAY_URL
                    },
                    apk: {
                        name: t("download_helper_mobile_android.download_apk"),
                        url: `https://github.com/TriliumNext/Trilium/releases/download/v${version}/TriliumNotes-v${version}-android.apk`
                    }
                }
            }
        },
        server: {
            docker: {
                title: t("download_helper_server_docker.title"),
                description: t("download_helper_server_docker.description"),
                helpUrl: "https://docs.triliumnotes.org/user-guide/setup/server/installation/docker",
                quickStartCode: "docker pull triliumnext/trilium\ndocker run -p 8080:8080 -d -v ./data:/home/node/trilium-data triliumnext/trilium",
                downloads: {
                    dockerhub: {
                        name: t("download_helper_server_docker.download_dockerhub"),
                        url: "https://hub.docker.com/r/triliumnext/trilium"
                    },
                    ghcr: {
                        name: t("download_helper_server_docker.download_ghcr"),
                        url: "https://github.com/TriliumNext/Trilium/pkgs/container/trilium"
                    }
                }
            },
            linux: {
                title: t("download_helper_server_linux.title"),
                description: t("download_helper_server_linux.description"),
                helpUrl: "https://docs.triliumnotes.org/user-guide/setup/server/installation/packaged-server",
                downloads: {
                    tarX64: {
                        recommended: true,
                        name: t("download_helper_server_linux.download_tar_x64"),
                        url: `https://github.com/TriliumNext/Trilium/releases/download/v${version}/TriliumNotes-Server-v${version}-linux-x64.tar.xz`,
                    },
                    tarArm64: {
                        recommended: true,
                        name: t("download_helper_server_linux.download_tar_arm64"),
                        url: `https://github.com/TriliumNext/Trilium/releases/download/v${version}/TriliumNotes-Server-v${version}-linux-arm64.tar.xz`
                    },
                    nixos: {
                        name: t("download_helper_server_linux.download_nixos"),
                        url: "https://docs.triliumnotes.org/user-guide/setup/server/installation/nixos"
                    }
                }
            },
            pikapod: {
                title: t("download_helper_server_hosted.title"),
                description: t("download_helper_server_hosted.description"),
                downloads: {
                    pikapod: {
                        recommended: true,
                        name: t("download_helper_server_hosted.download_pikapod"),
                        url: "https://www.pikapods.com/pods?run=trilium-next"
                    }
                }
            }
        }
    };
};

export function buildDownloadUrl(t: TFunction<"translation", undefined>, app: App, platform: Platform, format: string, architecture: Architecture): string {
    const downloadMatrix = getDownloadMatrix(t);

    if (app === "desktop") {
        return downloadMatrix.desktop[platform]?.downloads[format].url ??
            `https://github.com/TriliumNext/Trilium/releases/download/v${version}/TriliumNotes-v${version}-${platform}-${architecture}.${format}`;
    } else if (app === "server") {
        return downloadMatrix.server[platform]?.downloads[format].url ?? "#";
    }
    return "#";
}

export type DesktopPlatform = "windows" | "macos" | "linux";

export interface NightlyMatrix {
    desktop: DownloadMatrixEntry;
    android: DownloadMatrixEntry;
    server: DownloadMatrixEntry;
}

export const NIGHTLY_RELEASE_URL = "https://github.com/TriliumNext/Trilium/releases/tag/nightly";

const NIGHTLY_DOWNLOAD_URL = "https://github.com/TriliumNext/Trilium/releases/download/nightly";

/**
 * Builds the nightly downloads for one desktop platform and architecture. Every link points
 * straight at an asset of the `nightly` release, whose file names `nightly.yml` keeps fixed.
 */
export function getNightlyMatrix(
    t: TFunction<"translation", undefined>,
    platform: DesktopPlatform,
    architecture: Architecture
): NightlyMatrix {
    const desktopUrl = (format: string) =>
        `${NIGHTLY_DOWNLOAD_URL}/TriliumNotes-main-${platform}-${architecture}.${format}`;
    const desktopDownloads: Record<DesktopPlatform, Record<string, DownloadInfo>> = {
        windows: {
            exe: {
                recommended: true,
                name: t("download_helper_desktop_windows.download_exe"),
                url: desktopUrl("exe")
            },
            zip: { name: t("download_helper_desktop_windows.download_zip"), url: desktopUrl("zip") }
        },
        macos: {
            dmg: {
                recommended: true,
                name: t("download_helper_desktop_macos.download_dmg"),
                url: desktopUrl("dmg")
            },
            zip: { name: t("download_helper_desktop_macos.download_zip"), url: desktopUrl("zip") }
        },
        linux: {
            deb: {
                recommended: true,
                name: t("download_helper_desktop_linux.download_deb"),
                url: desktopUrl("deb")
            },
            rpm: {
                recommended: true,
                name: t("download_helper_desktop_linux.download_rpm"),
                url: desktopUrl("rpm")
            },
            AppImage: {
                name: t("download_helper_desktop_linux.download_appimage"),
                url: desktopUrl("AppImage")
            },
            flatpak: {
                name: t("download_helper_nightly.download_flatpak"),
                url: desktopUrl("flatpak")
            },
            zip: { name: t("download_helper_desktop_linux.download_zip"), url: desktopUrl("zip") }
        }
    };
    const tarName = architecture === "arm64"
        ? t("download_helper_server_linux.download_tar_arm64")
        : t("download_helper_server_linux.download_tar_x64");

    return {
        desktop: {
            title: getDownloadMatrix(t).desktop[platform]?.title ?? platform,
            description: t("download_helper_nightly.desktop_description"),
            downloads: desktopDownloads[platform]
        },
        android: {
            title: t("download_helper_nightly.android_title"),
            description: t("download_helper_nightly.android_description"),
            downloads: {
                apk: {
                    recommended: true,
                    name: t("download_helper_nightly.download_apk"),
                    url: `${NIGHTLY_DOWNLOAD_URL}/TriliumNotes-mobile-nightly.apk`
                }
            }
        },
        server: {
            title: t("download_helper_nightly.server_title"),
            description: t("download_helper_nightly.server_description"),
            quickStartTitle: t("download_helper_nightly.server_quick_start"),
            quickStartCode: "docker run -p 8080:8080 -d -v ./data:/home/node/trilium-data "
                + "triliumnext/trilium:main",
            downloads: {
                tar: {
                    recommended: true,
                    name: tarName,
                    url: `${NIGHTLY_DOWNLOAD_URL}/TriliumNotes-Server-main-linux-${architecture}.tar.xz`
                }
            }
        }
    };
}

export async function getArchitecture(): Promise<Architecture | null> {
    if (typeof window === "undefined") return null;

    if (getPlatform() === "macos") {
        return getMacArchitecture();
    }

    return await getArchitectureFromClientHints()
        ?? getArchitectureFromUserAgent()
        ?? "x64";
}

/**
 * macOS never reveals the architecture through the user agent: Safari and Firefox hardcode
 * "Intel Mac OS X" on Apple Silicon as well, and even Chromium reports "x86" when the browser itself
 * is being translated by Rosetta. The GPU name describes the actual machine, which is what the
 * download has to match, so it takes precedence over both.
 */
async function getMacArchitecture(): Promise<Architecture> {
    return getArchitectureFromGpu()
        ?? await getArchitectureFromClientHints()
        // Apple stopped selling Intel Macs in 2023, so a Mac we cannot identify (WebGL blocked for
        // fingerprinting reasons, a virtualised GPU) is far more likely to be Apple Silicon. Guessing
        // that way round is also the safer failure: the x64 build merely runs through Rosetta on
        // Apple Silicon, whereas the arm64 build does not start at all on an Intel Mac.
        ?? "arm64";
}

/**
 * Reads the architecture off the GPU name via WebGL, the only signal exposed to every macOS browser
 * that distinguishes an Apple Silicon Mac from an Intel one.
 *
 * Apple Silicon renders as `Apple GPU` (Safari), `Apple M1 Pro` or
 * `ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)` (Chromium, Firefox), whereas
 * Intel Macs name their Intel, AMD or NVIDIA GPU instead. Anything else (a paravirtualised GPU, no
 * WebGL at all) is inconclusive rather than Intel.
 */
function getArchitectureFromGpu(): Architecture | null {
    try {
        const gl = document.createElement("canvas").getContext("webgl");
        if (!gl) return null;

        const debugInfo = gl.getExtension("WEBGL_debug_renderer_info");
        const renderer = String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        if (/\bapple\s+(gpu|m\d)/i.test(renderer)) return "arm64";
        if (/\b(intel|amd|radeon|nvidia|geforce)\b/i.test(renderer)) return "x64";
        return null;
    } catch {
        // WebGL can be unavailable or blocked for fingerprinting reasons.
        return null;
    }
}

async function getArchitectureFromClientHints(): Promise<Architecture | null> {
    if (!navigator.userAgentData) return null;

    try {
        const { architecture } = await navigator.userAgentData.getHighEntropyValues(["architecture"]);
        if (!architecture) return null;
        return architecture.startsWith("arm") ? "arm64" : "x64";
    } catch {
        // Permissions policy may reject high entropy values.
        return null;
    }
}

function getArchitectureFromUserAgent(): Architecture | null {
    const userAgent = navigator.userAgent.toLowerCase();
    return (userAgent.includes("arm64") || userAgent.includes("aarch64")) ? "arm64" : null;
}

export function getPlatform(): Platform | null {
    if (typeof window === "undefined") return null;

    const userAgent = navigator.userAgent.toLowerCase();
    if (userAgent.includes('macintosh') || userAgent.includes('mac os x')) {
        return "macos";
    } else if (userAgent.includes('windows') || userAgent.includes('win32')) {
        return "windows";
    }
    return "linux";
}

export async function getRecommendedDownload(t: TFunction<"translation", undefined>): Promise<RecommendedDownload | null> {
    if (typeof window === "undefined") return null;
    const downloadMatrix = getDownloadMatrix(t);

    const architecture = await getArchitecture();
    const platform = getPlatform();
    if (!platform || !architecture) return null;

    const platformInfo = downloadMatrix.desktop[platform];
    if (!platformInfo) return null;

    const downloadInfo = platformInfo.downloads;
    const recommendedDownload = Object.entries(downloadInfo || {}).find(d => d[1].recommended);
    if (!recommendedDownload) return null;

    const format = recommendedDownload[0];
    const url = buildDownloadUrl(t, "desktop", platform, format || 'zip', architecture);

    const platformTitle = platformInfo.title;
    const name = typeof platformTitle === "string" ? platformTitle : platformTitle[architecture] as string;

    return {
        architecture,
        platform,
        url,
        name
    };
}
