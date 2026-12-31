# Promoted Attributes
<figure class="image image_resized" style="width:61.4%;"><img style="aspect-ratio:938/368;" src="Promoted Attributes_image.png" width="938" height="368"></figure>

Promoted attributes are [attributes](../Attributes.md) which are displayed prominently in the UI which allow them to be easily viewed and edited.

The promoted attributes are shown underneath the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/Notes/Title.md">Title</a> of the note, in a collapsible section. For full-height notes such as <a class="reference-link" href="../../Note%20Types/Canvas.md">Canvas</a>, the promoted attributes are collapsed by default to make room.

One way of seeing promoted attributes is as a kind of form with several fields. Each field is just regular attribute, the only difference is that they appear on the note itself.

Attributes can be pretty useful since they allow for querying and script automation etc. but they are also inconveniently hidden. This allows you to select few of the important ones and push them to the front of the user.

## Attribute definition

<figure class="image image-style-align-right image_resized" style="width:50%;"><img style="aspect-ratio:885/742;" src="2_Promoted Attributes_image.png" width="885" height="742"></figure>

In order to have promoted attributes, there needs to be a way to define them.

Technically, attributes are only name-value pairs where both name and value are strings.

The _Attribute definition_ specifies how should this value be interpreted:

*   Is it just string, or is it a date?
*   Should we allow multiple values or note?
*   Should we _promote_ the attribute or not?

## Types of attributes

Attribute definitions have a dedicated type field which will change how the value will be edited in the promoted attributes section.

The following types are supported:

*   _Text_, the default option which allows any type of text to be edited, similar to normal labels that don't have a type associated.
*   _Multi-line text_, similar to a normal text field, but rendered in a bigger text box that also supports writing on multiple lines.
*   _Number_, will display as a number input field with up/down arrows.
    *   Optionally a _precision_ which sets how many decimals the value steps by and is displayed with.
*   _Checkbox_, which renders as a checkbox for a true/false value. In the label definition, this type is written as `boolean`.
*   _Select,_ which provides a list of user-defined options when editing.
    *   The list is not fixed, meaning that new options can be easily added from the promoted attribute.
    *   Renaming an option does not change the existing values since the value is stored as text. Consider a [bulk rename](../Bulk%20Actions.md).
    *   The items do not have a custom color or icon. This is intentional as selects are meant to be light-weight. For a more customizable option, consider using <a class="reference-link" href="Relations.md">Relations</a> instead which use notes as items and those notes can be colorized and also carry an icon.
*   _Date,_ which provides a date picker.
*   _Date & Time,_ which provides a date & time picker.
*   _Time,_ which provides a time picker.
    *   The minutes are shown in steps of 5, or in steps of 1 on mobile. To switch between steps of 1, 5 and 10 minutes, hold <kbd>Ctrl</kbd> and scroll with the mouse wheel over the time, or pinch on a touchpad or a touch screen. This also applies to the _Date & Time_ type.
    *   To select a minute that is not shown, use the arrows above and below the minutes, or type the time in the field.
*   _URL,_ which provides a button to open the web address in a new window.
*   _Email_, which provides a button to quickly send an email to that address using your operating system's default app.
*   _Phone_, which provides a button to quickly call that number using your operating system's default app.
*   _Color_, which provides a color picker and a way to remove the value.
*   _Relation_, which points to another note and uses <a class="reference-link" href="Relations.md">Relations</a> instead of <a class="reference-link" href="Labels.md">Labels</a>.

> [!NOTE]
> For label-based attributes, these types are not enforced by the attribute system, meaning that changing the type afterwards does not guarantee that the values in it correspond to the type (e.g. turning a text into a number).

## Multiple values

When the definition allows multiple values, each value is shown as a chip and a new one is added in the box after them. Press the <span class="tn-icon bx bx-x"></span> on a chip to remove that value.

*   For free-form types such as _Text_, _Number_ or _Date_, press <kbd>Enter</kbd> (or leave the field) to add what was typed. The same value can be added more than once, for example two payments of the same amount.
*   For _Select_, _Checkbox_ and _Relation_ attributes, a value is picked from the list rather than typed, and each one can be picked only once.

## Default value

A label definition can give new notes a value for the label, so a field that is usually filled the same way doesn't have to be filled by hand. Set it in the _Default value_ field of the definition, or with a `default=` part in the definition itself:

```
#label:date(inheritable)="promoted,single,date,default=${now.format('YYYY-MM-DD')}"
#label:status(inheritable)="promoted,single,text,default=todo"
```

*   The default is applied once, when a note that sees the definition (inherited from a parent, or from a template) is created. Existing notes are not changed, and neither is the note that holds the definition, unless the definition was copied to it from its parent (`#child:label:status`).
*   A new note that is itself a template (`#template` or `#workspaceTemplate`) doesn't get the default, and neither do the notes below it, so they can't pass a fixed value on to the notes made from the template.
*   It never replaces a value: a value set while creating the note, or one lent by a template, wins over it.
*   Only notes created in the application and journal notes (day, week, month, quarter and year) get the default. Imported notes and notes created through ETAPI, by a script, by the web clipper or by an AI assistant don't. A backend script can ask for it by passing `appliesLabelDefaults: true` to `api.createNewNote()`.
*   If several definitions of the same label reach the note, only the nearest one counts, even when it has no default.
*   A calendar event doesn't get a default for the start or end date and time that were not set for it.
*   The value is evaluated like the <a class="reference-link" href="../Default%20Note%20Title.md">Default Note Title</a>, so it can use `now` (the current date and time in the client's time zone) and `parentNote`, e.g. `${now.format('YYYY-MM-DDTHH:mm')}` for a _Date & Time_ field or `${parentNote.title}`. A default that fails to evaluate sets nothing.
*   When the parent note is protected, a default that reads its title (`${parentNote.title}`) sets nothing, because labels are not encrypted.
*   A card added to the inbox column of a <a class="reference-link" href="../../Collections/Kanban%20Board.md">Kanban Board</a> doesn't get the default of the label the board is grouped by, so it stays in the inbox.

## Creating a new promoted attribute definition

To create a new promoted attribute:

1.  Go to a note.
2.  Go to the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar/Attributes%20tab.md">Attributes tab</a> in the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Right%20Sidebar.md">Right Sidebar</a>.
3.  Press the <span class="tn-icon bx bx-plus"></span> button for the top-most section (_Owned attributes_).
4.  Select either _Add new label definition…_ or _Add new relation definition…_.
5.  Select the name which will be name of the label or relation that will be created when the promoted attribute is edited.
6.  Ensure _Promoted_ is checked in order to display it at the top of notes.
7.  Optionally, choose an _Alias_ which will be displayed next to the promoted attribute instead of the attribute name. Generally it's best to choose a “user-friendly” name since it can contain spaces and other characters which are not supported as attribute names.
8.  Check _Inheritable_ to apply it to this note and all its descendants. To keep it only for the current note, un-check it.
9.  Press _Save & Close_ to apply the changes.

Alternatively, promoted attributes can be created from the <a class="reference-link" href="../../Basic%20Concepts%20and%20Features/UI%20Elements/Status%20bar.md">Status bar</a> by going to <span class="tn-icon bx bx-list-check"></span> (_Attributes_), pressing the <span class="tn-icon bx bx-plus"></span> button and selecting _Add new label definition…_. The resulting attribute can also be copy-pasted or written manually (albeit discouraged).

## How attribute definitions actually work

When a new promoted attribute definition is created, it creates a corresponding label prefixed with either `label` or `relation`, depending on the definition type:

```
#label:myColor(inheritable)="promoted,alias=Color,multi,color"
```

The only purpose of the attribute definition is to set up a template. If the attribute was marked as promoted, then it's also displayed to the user for easy editing.

<table>
    <tbody>
        <tr>
            <td><figure class="image"><img style="aspect-ratio:495/157;" src="1_Promoted Attributes_image.png" width="495" height="157"></figure></td>
            <td>Notice how the promoted attribute definition only creates a “Due date” box above the text content.</td>
        </tr>
        <tr>
            <td><figure class="image"><img style="aspect-ratio:663/160;" src="3_Promoted Attributes_image.png" width="663" height="160"></figure></td>
            <td>Once a value is set by the user, a new label (or relation, depending on the type) is created. The name of the attribute matches one set when creating the promoted attribute.</td>
        </tr>
    </tbody>
</table>

So there's one attribute for value and one for definition. But notice how a definition attribute can be made [Inheritable](Attribute%20Inheritance.md), meaning that it's also applied to all descendant notes. In this case, the definition is used for the whole sub-tree, while the "value" attributes are set for each note individually.

A value can be inherited as well. If a note has no value of its own, a field that holds a single value shows the one the note inherits (from an inheritable attribute on a parent note, or from <a class="reference-link" href="../Templates.md">Templates</a>). Changing the field creates a value on the note itself, which takes precedence over the inherited one; the parent's or the template's value stays as it is. To return to the inherited value, delete the note's own attribute in the _Owned attributes_ section.

## Using system attributes

It's possible to create promoted attributes out of system attributes, to be able to easily alter them.

Here are a few practical examples:

*   <a class="reference-link" href="../../Collections.md">Collections</a> already make use of this practice, for example:
    *   Calendars add “Start Date”, “End Date”, “Start Time” and “End Time” as promoted attributes. These map to system attributes such as `startDate` which are then interpreted by the calendar view.
    *   <a class="reference-link" href="../../Collections/Presentation.md">Presentation</a> adds a “Background” promoted attribute for each of the slide to easily be able to customize.
*   The Trilium documentation (which is edited in Trilium) uses a promoted attribute to be able to easily edit the `#shareAlias` (see <a class="reference-link" href="../Sharing.md">Sharing</a>) in order to form clean URLs.
*   If you always edit a particular system attribute such as `#color`, simply create a promoted attribute for it to make it easier.

### Inverse relation

Some relations always occur in pairs - my favorite example is on the family. If you have a note representing husband and note representing wife, then there might be a relation between those two of `isPartnerOf`. This is bidirectional relationship - meaning that if a relation is pointing from husband to wife then there should be always another relation pointing from wife to husband.

Another example is with parent-child relationship. Again these always occur in pairs, but in this case it's not exact same relation - the one going from parent to child might be called `isParentOf` and the other one going from child to parent might be called `isChildOf`.

Relation definition allows you to specify such "inverse relation" - for the relation you just define you specify which is the inverse relation. Note that in the second example we should have two relation definitions - one for `isParentOf` which defines `isChildOf` as inverse relation and then second relation definition for `isChildOf` which defines `isParentOf` as inverse relation.

What this does internally is that whenever we save a relation which has defined inverse relation, we check that this inverse relation exists on the relation target note. Similarly, when we delete relation, we also delete inverse relation on the target note.

## See also

*   The <a class="reference-link" href="../../Collections/Table.md">Table</a> collection makes heavy use of promoted attributes to define the columns of the table, since they already carry the type information. When made inheritable, it's also easy to change those fields when the child notes are opened.