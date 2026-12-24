import type { ConstructorData } from "./becca-interface.js";
import type AbstractBeccaEntity from "./entities/abstract_becca_entity.js";
import BAttachment from "./entities/battachment.js";
import BAttribute from "./entities/battribute.js";
import BBlob from "./entities/bblob.js";
import BBranch from "./entities/bbranch.js";
import BEtapiToken from "./entities/betapi_token.js";
import BNote from "./entities/bnote.js";
import BNotification from "./entities/bnotification.js";
import BNotificationChannelRecord from "./entities/bnotification_channel_record.js";
import BNotificationMark from "./entities/bnotification_mark.js";
import BNotificationPrivateText from "./entities/bnotification_private_text.js";
import BOption from "./entities/boption.js";
import BRecentNote from "./entities/brecent_note.js";
import BRevision from "./entities/brevision.js";

type EntityClass = new (row?: any) => AbstractBeccaEntity<any>;
type EntityClasses = Record<string, ConstructorData<any> & EntityClass>;

let entityClasses: EntityClasses | undefined;

function getEntityFromEntityName(entityName: string) {
    const classes = getEntityClasses();
    if (!(entityName in classes)) {
        throw new Error(`Entity for table '${entityName}' not found!`);
    }

    return classes[entityName];
}

function isEntityName(entityName: string) {
    return Object.hasOwn(getEntityClasses(), entityName);
}

/**
 * Built on the first use: the entities are part of an import cycle, so some of the classes can still
 * be undefined while this module loads.
 */
function getEntityClasses() {
    entityClasses ??= {
        attachments: BAttachment,
        attributes: BAttribute,
        blobs: BBlob,
        branches: BBranch,
        etapi_tokens: BEtapiToken,
        notes: BNote,
        notifications: BNotification,
        notification_channel_records: BNotificationChannelRecord,
        notification_marks: BNotificationMark,
        notification_private_texts: BNotificationPrivateText,
        options: BOption,
        recent_notes: BRecentNote,
        revisions: BRevision
    };
    return entityClasses;
}

export default {
    getEntityFromEntityName,
    isEntityName
};
