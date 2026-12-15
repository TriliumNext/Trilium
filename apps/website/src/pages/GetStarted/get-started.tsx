import { useLayoutEffect, useState } from "preact/hooks";
import Card from "../../components/Card.js";
import Section from "../../components/Section.js";
import {
    App, Architecture, buildDownloadUrl, DesktopPlatform, DownloadMatrixEntry, getArchitecture,
    getDownloadMatrix, getNightlyMatrix, getPlatform, NIGHTLY_RELEASE_URL, Platform, version
} from "../../download-helper.js";
import { usePageTitle } from "../../hooks.js";
import Button, { Link } from "../../components/Button.js";
import Icon from "../../components/Icon.js";
import helpIcon from "../../assets/boxicons/bx-help-circle.svg?raw";
import "./get-started.css";
import { useTranslation } from "react-i18next";

export default function DownloadPage() {
    const { t } = useTranslation();
    const [ currentArch, setCurrentArch ] = useState<Architecture>("x64");
    const [ userPlatform, setUserPlatform ] = useState<Platform>();
    const downloadMatrix = getDownloadMatrix(t);

    useLayoutEffect(() => {
        getArchitecture().then((arch) => setCurrentArch(arch ?? "x64"));
        setUserPlatform(getPlatform() ?? "windows");
    }, []);

    usePageTitle(t("get-started.title"));

    return (
        <>
            <Section title={t("get-started.desktop_title", { version })} className="fill accented download-desktop">
                <div className="architecture-switch">
                    <span>{t("get-started.architecture")}</span>

                    <div class="toggle-wrapper">
                        {(["x64", "arm64"] as const).map(arch => (
                            <a
                                href="#"
                                className={`arch ${arch === currentArch ? "active" : ""}`}
                                onClick={() => setCurrentArch(arch)}
                            >{arch}</a>
                        ))}
                    </div>
                </div>

                <div className="grid-3-cols download-desktop">
                    {reorderPlatforms(Object.entries(downloadMatrix.desktop), userPlatform ?? "")
                        .map(entry => (
                        <DownloadCard app="desktop" arch={currentArch} entry={entry} isRecommended={userPlatform === entry[0]} />
                    ))}
                </div>

                <div class="download-footer">
                    <Link href="https://github.com/TriliumNext/Trilium/releases/" openExternally>{t("get-started.older_releases")}</Link>
                </div>
            </Section>

            <Section title={t("get-started.mobile_title")} className="download-mobile">
                {Object.entries(downloadMatrix.mobile).map(entry => (
                    <DownloadCard app="mobile" arch={currentArch} entry={entry} />
                ))}
            </Section>

            <Section title={t("get-started.server_title")} className="download-server-section">
                <div className="grid-2-cols download-server">
                    {Object.entries(downloadMatrix.server).map(entry => (
                        <DownloadCard app="server" arch={currentArch} entry={entry} />
                    ))}
                </div>
            </Section>

            <NightlySection
                platform={userPlatform === "macos" || userPlatform === "linux" ? userPlatform : "windows"}
                arch={currentArch}
            />
        </>
    )
}

function NightlySection({ platform, arch }: { platform: DesktopPlatform, arch: Architecture }) {
    const { t } = useTranslation();
    const nightly = getNightlyMatrix(t, platform, arch);

    return (
        <Section
            title={t("get-started.nightly_title")}
            subtitle={t("get-started.nightly_subtitle")}
            className="download-nightly"
        >
            <div className="grid-3-cols">
                <DownloadCard app="desktop" arch={arch} entry={[ platform, nightly.desktop ]} />
                <DownloadCard app="desktop" arch={arch} entry={[ "android", nightly.android ]} />
                <DownloadCard app="server" arch={arch} entry={[ "server", nightly.server ]} />
            </div>

            <div class="download-footer">
                <Link href={NIGHTLY_RELEASE_URL} openExternally>{t("get-started.nightly_all_downloads")}</Link>
                <Link href="https://docs.triliumnotes.org/user-guide/advanced-usage/nightly-release" openExternally>
                    {t("get-started.nightly_learn_more")}
                </Link>
            </div>
        </Section>
    );
}

export function DownloadCard({ app, arch, entry: [ platform, entry ], isRecommended }: {
    app: App,
    arch: Architecture,
    entry: [string, DownloadMatrixEntry],
    isRecommended?: boolean;
}) {
    function unwrapText(text: string | Record<Architecture, string>) {
        return (typeof text === "string" ? text : text[arch]);
    }

    const { t } = useTranslation();
    const allDownloads = Object.entries(entry.downloads);
    const recommendedDownloads = allDownloads.filter(download => download[1].recommended);
    const restDownloads = allDownloads.filter(download => !download[1].recommended);

    return (
        <Card
            title={
                <>
                    {unwrapText(entry.title)}
                    {entry.helpUrl && (
                        <Link
                            className="more-info"
                            href={entry.helpUrl}
                            openExternally
                        >
                            <Icon svg={helpIcon} />
                        </Link>
                    )}
                    </>
            }
            className={`download-card ${platform} ${isRecommended ? "recommended" : ""}`}
        >
            {unwrapText(entry.description)}

            {entry.quickStartTitle && <p class="quick-start-title">{entry.quickStartTitle}</p>}
            {entry.quickStartCode && (
                <pre className="quick-start">
                    <code>{entry.quickStartCode}</code>
                </pre>
            )}

            <div class="download-options">
                <div className="recommended-options">
                    {recommendedDownloads.map(recommendedDownload => (
                        <Button
                            className="recommended"
                            href={recommendedDownload[1].url
                                ?? buildDownloadUrl(t, app, platform as Platform, recommendedDownload[0], arch)}
                            text={recommendedDownload[1].name}
                            openExternally={!!recommendedDownload[1].url}
                        />
                    ))}
                </div>

                <div class="other-options">
                    {restDownloads.map(download => (
                        <Link
                            href={download[1].url
                                ?? buildDownloadUrl(t, app, platform as Platform, download[0], arch)}
                            openExternally={!!download[1].url}
                        >
                            {download[1].name}
                        </Link>
                    ))}
                </div>
            </div>
        </Card>
    )
}

function reorderPlatforms(entries: [string, DownloadMatrixEntry][], platformToCenter: Platform | "") {
    const entryToCenter = entries.find(x => x[0] === platformToCenter);
    if (!entryToCenter) return entries;

    const others = entries.filter(x => x !== entryToCenter);
    const mid = Math.floor(others.length / 2);
    others.splice(mid, 0, entryToCenter);
    return others;
}
