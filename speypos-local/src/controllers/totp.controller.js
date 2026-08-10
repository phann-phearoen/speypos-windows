import * as staffRepo from '../storage/repositories/staff.repo.js';
import * as staffTotpRepo from '../storage/repositories/staff-totp.repo.js';
import * as grantRepo from '../storage/repositories/authorization-grant.repo.js';
import * as orderRepo from '../storage/repositories/order.repo.js';
import * as shiftRepo from '../storage/repositories/shift.repo.js';
import * as totpService from '../services/totp.service.js';
import { verifyPassword } from '../utils/hash.js';
import { AUTHORIZATION_ACTIONS, GRANT_TTL_MS } from '../constants/authorization.constants.js';
import { ORDER_STATUS } from '../constants/order.constants.js';
import { logger } from '../utils/logger.js';

// Validates that the resource an action targets actually exists and is in a state the
// action can be applied to, so a bad/typo'd resource_id doesn't spend a single-use code for nothing.
const RESOURCE_VALIDATORS = {
  [AUTHORIZATION_ACTIONS.ORDER_VOID]: (resourceId) => {
    const order = orderRepo.getOrderById(resourceId);
    if (!order) {
      return 'Order not found';
    }
    if (order.status !== ORDER_STATUS.COMPLETED) {
      return 'Order is not in a voidable state';
    }
    if (shiftRepo.isShiftClosed(order.shift_id)) {
      return 'Cannot void an order from a closed shift.';
    }
    return null;
  },
};

/**
 * Enrolls (or re-enrolls) an admin's authenticator. Requires the admin's own password
 * to prove the caller is that specific admin, not just "an" admin (the role header alone
 * is not sufficient to authorize regenerating someone else's secret).
 * The plain secret/QR is only ever returned in this response; it cannot be retrieved again afterward.
 */
export async function enroll(req, res) {
  try {
    const { staff_id, password } = req.body;
    if (!staff_id || !password) {
      return res.status(400).json({ error: 'Missing required fields: staff_id and password' });
    }

    const staff = staffRepo.getStaffByIdForAuth(staff_id);
    if (!staff || staff.role !== 'admin') {
      return res.status(404).json({ error: 'Admin staff member not found' });
    }

    if (!verifyPassword(password, staff.password)) {
      return res.status(403).json({ error: 'Incorrect password' });
    }

    const secret = totpService.generateSecret();
    staffTotpRepo.upsertSecret(staff_id, secret);
    const { otpauth_url, qr_data_url } = await totpService.getEnrollmentQr(secret, staff.name);

    res.status(200).json({ otpauth_url, qr_data_url, secret });
  } catch (error) {
    logger.error('Failed to enroll TOTP authenticator', { error: error.message });
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

export function getStatus(req, res) {
  try {
    const { staffId } = req.params;
    res.status(200).json(staffTotpRepo.getStatus(staffId));
  } catch (error) {
    logger.error('Failed to get TOTP status', { error: error.message });
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

/**
 * Staff pathway: spends one authorizing admin's current code to grant a single
 * action against a specific resource (e.g. voiding one order).
 */
export function verify(req, res) {
  try {
    const {
      admin_staff_id,
      code,
      action,
      resource_type,
      resource_id,
      requested_by_staff_id,
      reason,
    } = req.body;

    if (!admin_staff_id || !code || !action || !resource_type || !resource_id || !requested_by_staff_id) {
      return res.status(400).json({ error: 'Missing required fields for authorization' });
    }

    const admin = staffRepo.getStaffById(admin_staff_id);
    if (!admin || admin.role !== 'admin' || admin.status !== 'active') {
      return res.status(404).json({ error: 'Authorizing admin not found or inactive' });
    }

    const secret = staffTotpRepo.getSecret(admin_staff_id);
    if (!secret) {
      return res.status(400).json({ error: 'This admin has not set up an authenticator yet' });
    }

    const codeStep = totpService.verifyCode(secret, code);
    if (codeStep === null) {
      return res.status(401).json({ error: 'Invalid or expired code' });
    }

    const validateResource = RESOURCE_VALIDATORS[action];
    if (validateResource) {
      const resourceError = validateResource(resource_id);
      if (resourceError) {
        return res.status(400).json({ error: resourceError });
      }
    }

    if (grantRepo.findByAdminAndStep(admin_staff_id, codeStep)) {
      return res.status(409).json({ error: 'This code has already been used' });
    }

    const grant = grantRepo.createGrant({
      action,
      resourceType: resource_type,
      resourceId: resource_id,
      adminStaffId: admin_staff_id,
      requestedByStaffId: requested_by_staff_id,
      codeStep,
      reason,
    });

    res.status(200).json({ granted: true, expires_at: grant.created_at + GRANT_TTL_MS });
  } catch (error) {
    logger.error('Failed to verify authorization code', { error: error.message });
    res.status(500).json({ error: 'Internal Server Error' });
  }
}
