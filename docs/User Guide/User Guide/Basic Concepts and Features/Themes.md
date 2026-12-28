# Themes
## Default Themes

Trilium comes with a couple pre-installed color themes, with the default being a light theme. To switch to a dark theme or any other available theme, navigate to the <span class="tn-icon bx bx-cog"></span> Options menu (accessible via the app icon in the top-left corner), select the Appearance tab, and choose your preferred theme. The _Theme_ submenu of the <a class="reference-link" href="UI%20Elements/Global%20menu.md">Global menu</a> switches the theme and the color scheme as well.

<figure class="image"><img style="aspect-ratio:1616/720;" src="Themes_demo-dark.webp" width="1616" height="720"></figure>

> [!IMPORTANT]
> The _Legacy_ theme is deprecated and no longer maintained. Use the _Modern_ theme instead, or a custom theme that is based on the _Modern_ theme.

While a dark theme is active, Trilium asks the Dark Reader browser extension not to darken the page a second time. Dark Reader still darkens the light themes. After switching from a dark theme to a light one, reload the page (<kbd>Ctrl</kbd>+<kbd>R</kbd>) for Dark Reader to take effect again.

## E-ink screens

An e-paper screen refreshes slowly and shows no fine shading, so transitions, shadows and translucent panels come out as smudges and flicker. On such a device, go to the <span class="tn-icon bx bx-cog"></span> Options → _Appearance_ → _E-ink display_ and turn on _E-ink mode_. It shows the app in a plain light theme with white surfaces in place of the chosen theme, and turns off transitions and animations, shadows and background effects at once, whatever the _Performance_ settings say, hiding them while it is on. In a handwriting note laid out in pages, the area around the pages is white too, and each page has a black outline. The lines and dots of the paper are drawn in a solid gray. On a phone-sized screen, a swipe from the left edge does not open the note tree, as the palm resting on that edge while writing would set it off; the _Note tree_ button at the start of the title row and the system back button still open it. The login page follows the mode as well. The setting is per device, so the same notes keep their effects on other screens. The mobile app turns the mode on by itself when installed on an Onyx Boox tablet, from its first setup screen; it can be turned off as usual.

## Creating Custom CSS Themes

Trilium supports custom user themes, allowing you to personalize the application's appearance. To create a custom theme, follow these steps:

1.  **Create a CSS Code Note**: Start by creating a new [code note](../Note%20Types/Code.md) with the `CSS` type.
2.  **Annotate with** `#appTheme`: Add the [attribute](../Advanced%20Usage/Attributes.md) `#appTheme=my-theme-name` to your note, where `my-theme-name` is the name of your custom theme.
3.  **Define Your Styles**: Write your custom CSS within the note.

By default, a custom theme is based on the deprecated _Legacy_ theme. To base it on the _Modern_ theme instead, see <a class="reference-link" href="../Theme%20development/Customize%20the%20Next%20theme.md">Customize the Next theme</a>.

<details open="">
    <summary>Example of a custom theme</summary>
    <pre><code class="language-text-x-trilium-auto">@font-face {
  font-family: 'Raleway';
  font-style: normal;
  font-weight: 400;
  src: url('/custom/fonts/raleway.woff2') format('woff2');
}&#10;
:root {
    --main-font-family: 'Raleway' !important;
    --main-font-size: normal;
    --tree-font-family: inherit;
    --tree-font-size: normal;
    --detail-font-family: inherit;
    --detail-font-size: normal;
    --detail-text-font-family: 'Garamond' !important;&#10;
    --main-background-color: #404552;
    --main-text-color: #AFB8C6;
    --main-border-color: #AFB8C6;
    --accented-background-color: #383C4A;
    --more-accented-background-color: #2F343F;
    --header-background-color: #383C4A;
    --button-background-color: #2F343F;
    --button-disabled-background-color: #404552;
    --button-border-color: #333;
    --button-text-color: #AFB8C6;
    --button-border-radius: 2px;
    --primary-button-background-color: #6c757d;
    --primary-button-text-color: white;
    --primary-button-border-color: #6c757d;
    --muted-text-color: #86919F;
    --input-text-color: #AFB8C6;
    --input-background-color: #404552;
    --hover-item-text-color: white;
    --hover-item-background-color: #4877B1;
    --active-item-text-color: white;
    --active-item-background-color: #4877B1;
    --menu-text-color: #AFB8C6;
    --menu-background-color: #383C4A;
    --tooltip-background-color: #383C4A;
    --link-color: lightskyblue;
    --modal-background-color: #404552;
    --modal-backdrop-color: black;
    --scrollbar-thumb-color: rgba(175, 184, 198, 0.5);
}&#10;
body .note-detail-text {
    font-size: 120%;
}&#10;
body .CodeMirror {
    filter: invert(100%) hue-rotate(180deg);
}</code></pre>
    <p>&nbsp;</p>
</details>

 

### Activating Your Custom Theme

Once you've created your custom theme:

1.  Go to "Menu" -> "Options" (<span class="tn-icon bx bx-cog"></span>) -> "Appearance."
2.  In the theme selection dropdown, you should see your custom theme listed under the name you provided with the `#appTheme` [label](../Advanced%20Usage/Attributes.md).
3.  Select your custom theme to activate it.

Your custom theme is also listed under <a class="reference-link" href="UI%20Elements/Global%20menu.md">Global menu</a> → _Theme_, with the icon of its note.

If you make changes to your theme, press Ctrl + R to reload the frontend and apply your updates.

### Sharing and Importing Themes

Custom themes can be exported as `.tar` archives, which can be shared with other users. However, be cautious when importing themes from untrusted sources, as they may contain executable scripts that could pose security risks.

An example user theme, _Steel Blue_, is available in the demo document.

![Steel Blue Theme](Themes_steel-blue.png)

### Using Custom CSS for Specific Purposes

In addition to full themes, Trilium allows for custom CSS that isn't tied to a theme. This can be particularly useful in scripting contexts, where you might want to modify specific UI elements, such as changing the colors of notes in the tree view.

### Applying Custom CSS

To use custom CSS:

1.  **Create a CSS Code Note**: Create a new <a class="reference-link" href="../Note%20Types/Code.md">Code</a> note with the `CSS` type.
2.  **Add the** `appCss` **Label**: Annotate the note with the `#appCss` [label](../Advanced%20Usage/Attributes.md).
3.  **Write Your CSS**: Add your custom CSS rules to the note.

For example:

```
/* Custom CSS to style specific elements */
.tree-item {
    color: #ff6347; /* Change tree item color */
}
```

When Trilium's frontend starts, all notes labeled with `appCss` are automatically included in the style element of the HTML page.

After making changes, press Ctrl + R to reload the frontend and apply your new styles.

![](Themes_image.jpg)

### Styling Specific Notes in the Tree

To apply specific styles to certain notes in the tree:

*   **Use the** `cssClass` **Attribute**: Add the `cssClass` [attribute](../Advanced%20Usage/Attributes.md) to a note, and assign it a value representing the desired CSS class.
*   **Define an** `iconClass`: You can also define a custom icon for a note using the `iconClass` attribute, selecting from [Box Icons](https://boxicons.com) or your own custom classes.

For example, if you want to style notes of a specific type, such as notes containing PNG images, you can target them with classes like `type-image mime-image-png`.

### User-Provided Themes

A gallery of user-created themes is available, showcasing the variety of customizations that the Trilium community has developed. For more information, check the <a class="reference-link" href="Themes/Theme%20Gallery.md">Theme Gallery</a>.

### Asset Path Management

When referencing built-in assets like images in your custom themes or CSS, you can avoid hardcoding version numbers by using the `vX` alias. For example, instead of specifying `/assets/v0.57.0-beta/images/icon-grey.png`, you can use `/assets/vX/images/icon-grey.png` to keep your theme compatible with future versions of Trilium.