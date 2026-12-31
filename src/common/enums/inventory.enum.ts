/** Whether an item is used up (consumable) or kept and lent out (asset). */
export enum InventoryItemKind {
  CONSUMABLE = 'consumable',
  ASSET = 'asset',
}

export enum InventoryItemStatus {
  ACTIVE = 'active',
  ARCHIVED = 'archived',
}

export enum InventoryUnit {
  PIECE = 'piece',
  PACK = 'pack',
  BOX = 'box',
  CARTON = 'carton',
  BOTTLE = 'bottle',
  BAG = 'bag',
  ROLL = 'roll',
  SET = 'set',
  LITRE = 'litre',
  KILOGRAM = 'kg',
  METRE = 'metre',
}

export enum InventoryCondition {
  GOOD = 'good',
  FAIR = 'fair',
  NEEDS_REPAIR = 'needs_repair',
  DAMAGED = 'damaged',
}

/**
 * Every change to stock is one of these.
 *  RECEIVE    stock comes in (bought, donated)
 *  ISSUE      stock goes out to a person or group; assets are expected back
 *  RETURN     something issued earlier comes back
 *  ADJUST     a stock count found a different number
 *  WRITE_OFF  stock is gone for good (damaged, expired, lost)
 *  CHECK      someone looked the item over; stock does not change
 */
export enum InventoryMovementType {
  RECEIVE = 'receive',
  ISSUE = 'issue',
  RETURN = 'return',
  ADJUST = 'adjust',
  WRITE_OFF = 'write_off',
  CHECK = 'check',
}

export enum InventoryWriteOffReason {
  DAMAGED = 'damaged',
  EXPIRED = 'expired',
  LOST = 'lost',
  STOLEN = 'stolen',
  OTHER = 'other',
}
