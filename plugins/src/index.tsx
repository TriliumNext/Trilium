import type { PluginModule } from "@triliumnext/plugin-sdk";
import { SvgSplitEditor } from "@triliumnext/plugin-sdk/ui";

const PLACEHOLDER = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 80">
    <text x="200" y="46" text-anchor="middle" font-size="20" fill="currentColor">Music sheet goes here</text>
</svg>`;

function MusicSheet() {
    return <SvgSplitEditor renderSvg={renderSheet} />;
}

function renderSheet() {
    return PLACEHOLDER;
}

export const noteTypes: PluginModule["noteTypes"] = {
    "text/vnd.abc": MusicSheet
};
