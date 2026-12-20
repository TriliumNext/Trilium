import CollectionProperties from "../../note_bars/CollectionProperties";
import { ViewModeProps } from "../interface";

export default function TasksView({ note }: ViewModeProps<object>) {
    return (
        <div className="tasks-view">
            <CollectionProperties note={note} />
        </div>
    );
}
