import mongoose from 'mongoose';

const counterSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 }
});

export const Counter = mongoose.model('Counter', counterSchema);

/**
 * Ensure a sequence counter is at least the highest existing numeric _id of a model
 * so newly generated IDs never collide with manually seeded documents.
 */
export async function syncSequenceMinValue(sequenceName, model) {
  if (!model || typeof model.findOne !== 'function') return;

  const highestDoc = await model
    .findOne({ _id: { $type: 'number' } })
    .sort({ _id: -1 })
    .select('_id')
    .lean();

  const maxId = highestDoc?._id;
  if (typeof maxId !== 'number' || !Number.isFinite(maxId)) return;

  const current = await Counter.findById(sequenceName).lean();
  if (!current) {
    try {
      await Counter.create({ _id: sequenceName, seq: maxId });
    } catch (err) {
      if (err?.code === 11000) {
        await Counter.updateOne(
          { _id: sequenceName, seq: { $lt: maxId } },
          { $set: { seq: maxId } }
        );
      } else {
        throw err;
      }
    }
  } else if ((current.seq || 0) < maxId) {
    await Counter.updateOne(
      { _id: sequenceName, seq: { $lt: maxId } },
      { $set: { seq: maxId } }
    );
  }
}

export async function getNextSequenceValue(sequenceName, model = null) {
  if (model) {
    await syncSequenceMinValue(sequenceName, model);
  }

  const sequenceDocument = await Counter.findByIdAndUpdate(
    sequenceName,
    { $inc: { seq: 1 } },
    { returnDocument: 'after', upsert: true }
  );
  return sequenceDocument.seq;
}

export default {
  Counter,
  syncSequenceMinValue,
  getNextSequenceValue
};
