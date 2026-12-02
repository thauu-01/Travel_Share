import BaseRepository from './base.repository.js';
import { Payment } from '../models/index.js';

class PaymentRepository extends BaseRepository {
  constructor() {
    super(Payment);
  }

  async findByTxnRef(txn_ref) {
    return await this.model.findOne({ txn_ref });
  }

  async markAsSuccessIfPending(txn_ref, extraFields = {}) {
    return await this.model.findOneAndUpdate(
      { txn_ref, status: 'pending' },
      {
        $set: {
          status: 'success',
          ...extraFields
        }
      },
      { new: true }
    );
  }

  async markAsFailedIfPending(txn_ref, responseCode = null) {
    return await this.model.findOneAndUpdate(
      { txn_ref, status: 'pending' },
      {
        $set: {
          status: 'failed',
          vnp_response_code: responseCode
        }
      },
      { new: true }
    );
  }

  async getUserPayments(userId) {
    return await this.model.find({ user_id: userId }).sort({ createdAt: -1 });
  }

  async getAllPaymentsWithUsers({ page = 1, limit = 20 }) {
    const limitNum = parseInt(limit);
    const skipNum = (parseInt(page) - 1) * limitNum;

    const count = await this.model.countDocuments();
    const payments = await this.model.find()
      .populate('user', 'id full_name email')
      .sort({ createdAt: -1 })
      .limit(limitNum)
      .skip(skipNum);

    return {
      payments,
      pagination: {
        total: count,
        page: parseInt(page),
        limit: limitNum,
        totalPages: Math.ceil(count / limitNum)
      }
    };
  }
}

const repoInstance = new PaymentRepository();
export { repoInstance as PaymentRepository };
export default repoInstance;
