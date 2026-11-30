/**
 * Booking Service — all booking business logic lives here.
 * Controllers call services; services call repositories.
 * Routes/controllers remain thin.
 */

const bookingRepository = require("../repositories/booking.repository");
const customerService = require("./customer.service");
const availabilityService = require("./availability.service");
const { BadRequestError, NotFoundError, ConflictError } = require("../helpers/errors");
const paymentService = require("./payment.service");
const accountingEngine = require("./accountingEngine.service");
const { sequelize, Booking, Payment, Receipt, ChartOfAccount } = require("../models");
const paymentRepository = require("../repositories/payment.repository");
const accountStatementRepo = require("../repositories/accountStatement.repository");
const cashBookRepo = require("../repositories/cashBook.repository");
const bankBookRepo = require("../repositories/bankBook.repository");

class BookingService {
  /**
   * List all bookings with filters.
   */
  async listBookings({ tenantId, environmentId, userRole, userId, status, month, hall, search, query }) {
    const { rows, total, page, limit } = await bookingRepository.findAllFiltered({
      tenantId,
      environmentId,
      userRole,
      userId,
      status,
      month,
      hall,
      search,
      query,
    });

    // Map for frontend compatibility (id = bookingId, _id = pk)
    const data = rows.map((b) => {
      const bData = b.toJSON ? b.toJSON() : b;
      return {
        ...bData,
        id: bData.bookingId,
        _id: bData.id,
        billNumber: bData.status === "Closed" ? (bData.billNumber || null) : null,
      };
    });

    return { data, total, page, limit };
  }

  /**
   * Get a single booking by its bookingId (e.g., "BK001").
   */
  async getBooking(bookingId, { tenantId, environmentId }) {
    const booking = await bookingRepository.findByBookingId(bookingId, { tenantId, environmentId });
    if (!booking) throw new NotFoundError("Booking");
    if (booking.status !== "Closed") {
      booking.billNumber = null;
    }
    return booking;
  }

  /**
   * Get dashboard statistics.
   */
  async getDashboardStats({ tenantId, environmentId, userRole, userId }) {
    return bookingRepository.getDashboardStats({ tenantId, environmentId, userRole, userId });
  }

  /**
   * Create a new booking.
   */
  async createBooking(data, { tenantId, environmentId }) {
    if (!data.customerName || !data.phone || !data.date) {
      throw new BadRequestError("Customer name, phone, and date are required");
    }

    // --- Availability Check ---
    if (data.hall && data.session) {
      const avail = await availabilityService.checkAvailability({
        tenantId,
        environmentId,
        hall: data.hall,
        date: data.date,
        session: data.session
      });
      if (!avail.available) {
        throw new ConflictError(`This session has just been booked by another user. Please choose another session. (${avail.reason})`);
      }
    }

    let customerId = null;
    try {
      const { customer } = await customerService.findOrCreateCustomer({
        name: data.customerName,
        phone: data.phone,
        gender: data.gender,
        place: data.place,
        address: data.address,
      }, { tenantId, environmentId, createdBy: data.createdBy || null });
      customerId = customer.id;
    } catch (e) {
      console.error("Failed to create customer for booking:", e);
    }

    let billNumber = null;
    let invoiceStatus = "Pending";
    if (data.status === "Closed") {
      billNumber = await this.generateNextBillNumber(tenantId, environmentId);
      invoiceStatus = "Generated";
    }

    const booking = await bookingRepository.create({
      tenantId,
      environmentId,
      customerId,
      enquiryId: data.enquiryId || null,
      customerName: data.customerName,
      phone: data.phone,
      address: data.address || "",
      clientGstNumber: data.clientGstNumber || "",
      bookedBy: data.bookedBy || "",
      bookingParty: data.bookingParty || "",
      eventType: data.eventType,
      hall: data.hall,
      date: data.date,
      session: data.session || "Full Day",
      guests: Number(data.guests) || 0,
      advance: 0, // Will be updated by paymentService
      totalAmount: Number(data.totalAmount) || 0,
      status: data.status || "Enquiry",
      billNumber,
      invoiceStatus,
      notes: data.notes || "",
      // Extended Contract Fields
      brideName: data.brideName || "",
      brideFatherName: data.brideFatherName || "",
      brideMotherName: data.brideMotherName || "",
      bridePhone: data.bridePhone || "",
      brideAddress: data.brideAddress || "",
      groomName: data.groomName || "",
      groomFatherName: data.groomFatherName || "",
      groomMotherName: data.groomMotherName || "",
      groomPhone: data.groomPhone || "",
      groomAddress: data.groomAddress || "",
      fatherName: data.fatherName || "",
      motherName: data.motherName || "",
      email: data.email || "",
      whatsapp: data.whatsapp || "",
      decoration: data.decoration || "",
      catering: data.catering || "",
      sound: data.sound || "",
      facilities: data.facilities || [],
      specialInstructions: data.specialInstructions || "",
      package: data.package || "",
      discount: Number(data.discount) || 0,
      taxes: Number(data.taxes) || 0,
      taxPercentage: Number(data.taxPercentage) || 0,
      depositAmount: Number(data.depositAmount) || 0,
      createdBy: data.createdBy,
    });

    // Create accounting journal entry (Customer Outstanding ↔ Hall Booking Income)
    try {
      await accountingEngine.onBookingCreated(booking, {
        tenantId, environmentId, createdBy: data.createdBy || null,
      });
    } catch (e) {
      console.error("[BookingService] Accounting engine error:", e);
    }
    if (Number(data.advance) > 0 && data.paymentMethod) {
      try {
        if (data.paymentMethod === "UPI" && data.upiAmount && data.upiAmount.includes(",")) {
          // It's a split UPI payment
          const ids = (data.upiId || "").split(",");
          const amounts = data.upiAmount.split(",");
          const names = (data.upiName || "").split(",");
          const collectors = (data.receivedBy || "").split(",");
          
          for (let i = 0; i < amounts.length; i++) {
             const amt = Number(amounts[i]) || 0;
             if (amt > 0) {
               const col = collectors[i] ? collectors[i].trim() : "";
               const nte = (names[i] ? ` - ${names[i]}` : "");
               const formattedNotes = col ? `Collected By: ${col}\n${nte}` : nte;
               
               await paymentService.recordPayment({
                 bookingId: booking.id,
                 customerId: booking.customerId,
                 amount: amt,
                 paymentMode: data.paymentMethod,
                 paymentDate: data.collectionDate ? new Date(data.collectionDate).toISOString() : new Date().toISOString(),
                 referenceNumber: ids[i] || "",
                 notes: formattedNotes,
                 bankId: null 
               }, { tenantId, environmentId, createdBy: data.createdBy || null });
             }
          }
        } else {
          const col = data.receivedBy ? data.receivedBy.trim() : "";
          const baseNotes = data.paymentRemarks || "Advance payment at booking";
          const formattedNotes = col ? `Collected By: ${col}\n${baseNotes}` : baseNotes;

          await paymentService.recordPayment({
            bookingId: booking.id,
            customerId: booking.customerId,
            amount: Number(data.advance),
            paymentMode: data.paymentMethod,
            paymentDate: data.collectionDate ? new Date(data.collectionDate).toISOString() : new Date().toISOString(),
            referenceNumber: data.upiId || data.accountName || "",
            notes: formattedNotes,
            bankId: null // Optional depending on schema
          }, { tenantId, environmentId, createdBy: data.createdBy || null });
        }
      } catch (e) {
        console.error("Failed to record advance payment during booking:", e);
      }
    }

    const bData = booking.toJSON ? booking.toJSON() : booking;
    return {
      ...bData,
      id: bData.bookingId,
      _id: bData.id,
    };
  }

  /**
   * Update an existing booking.
   */
  async updateBooking(bookingId, data, { tenantId, environmentId }) {
    const booking = await bookingRepository.findByBookingId(bookingId, { tenantId, environmentId });
    if (!booking) {
      throw new NotFoundError("Booking");
    }

    // --- Availability Check ---
    if (data.hall && data.date && data.session) {
      const avail = await availabilityService.checkAvailability({
        tenantId,
        environmentId,
        hall: data.hall,
        date: data.date,
        session: data.session,
        ignoreBookingId: booking.id
      });
      if (!avail.available) {
        throw new ConflictError(`This session has just been booked by another user. Please choose another session. (${avail.reason})`);
      }
    }

    const fields = [
      "customerName", "phone", "eventType", "hall", "date", "session", "guests", 
      "totalAmount", "status", "notes", "taxes", "taxPercentage",
      "address", "clientGstNumber", "bookedBy", "bookingParty", 
      "brideName", "brideFatherName", "brideMotherName", "bridePhone", "brideAddress", 
      "groomName", "groomFatherName", "groomMotherName", "groomPhone", "groomAddress", 
      "fatherName", "motherName", "email", "whatsapp", "decoration", "catering", 
      "sound", "facilities", "specialInstructions", "package", "discount", "cancellationReason", "depositAmount"
    ];
    const updateData = {};
    fields.forEach((f) => {
      if (data[f] !== undefined) {
        updateData[f] = ["guests", "totalAmount", "taxes", "taxPercentage", "discount", "depositAmount"].includes(f)
          ? Number(data[f]) || 0
          : data[f];
      }
    });

    if (data.status === "Closed" && !booking.billNumber) {
      updateData.billNumber = await this.generateNextBillNumber(tenantId, environmentId);
      updateData.invoiceStatus = "Generated";
    } else if (data.status && data.status !== "Closed" && booking.billNumber) {
      updateData.billNumber = null;
    }

    const updated = await bookingRepository.update(booking, updateData);

    // Rebuild the accounting journal entry (Customer Outstanding ↔ Hall Booking Income)
    try {
      await accountingEngine.onBookingUpdated(updated, {
        tenantId, environmentId, createdBy: data.createdBy || null,
      });
    } catch (e) {
      console.error("[BookingService] Accounting engine error on update:", e);
    }

    // Handle advance payment: if advance increased, record the difference as a proper payment
    const newAdvance = Number(data.advance) || 0;
    const oldAdvance = Number(booking.advance) || 0;
    const advanceDiff = newAdvance - oldAdvance;

    if (advanceDiff > 0 && data.paymentMethod) {
      try {
        if (data.paymentMethod === "UPI" && data.upiAmount && data.upiAmount.includes(",")) {
          // Split UPI payment
          const ids = (data.upiId || "").split(",");
          const amounts = data.upiAmount.split(",");
          const names = (data.upiName || "").split(",");
          const collectors = (data.receivedBy || "").split(",");
          
          for (let i = 0; i < amounts.length; i++) {
            const amt = Number(amounts[i]) || 0;
            if (amt > 0) {
              await paymentService.recordPayment({
                bookingId: booking.id,
                customerId: booking.customerId,
                amount: amt,
                paymentMode: data.paymentMethod,
                paymentDate: data.collectionDate ? new Date(data.collectionDate).toISOString() : new Date().toISOString(),
                referenceNumber: ids[i] || "",
                notes: (collectors[i] || "") + (names[i] ? ` - ${names[i]}` : ""),
                bankId: null
              }, { tenantId, environmentId, createdBy: data.createdBy || null });
            }
          }
        } else {
          // Standard single payment
          await paymentService.recordPayment({
            bookingId: booking.id,
            customerId: booking.customerId,
            amount: advanceDiff,
            paymentMode: data.paymentMethod,
            paymentDate: data.collectionDate ? new Date(data.collectionDate).toISOString() : new Date().toISOString(),
            referenceNumber: data.upiId || data.accountName || "",
            notes: data.paymentRemarks || data.receivedBy || "Payment recorded via booking edit",
            bankId: null
          }, { tenantId, environmentId, createdBy: data.createdBy || null });
        }
      } catch (e) {
        console.error("Failed to record payment during booking edit:", e);
      }
    } else if (advanceDiff > 0 && !data.paymentMethod) {
      // Advance increased but no payment method selected — just update the field directly
      updated.advance = newAdvance;
      await updated.save({ hooks: false });
    }

    // Fetch the final state of the booking after payments update it
    const finalBooking = await bookingRepository.findByBookingId(bookingId, { tenantId, environmentId });

    const bData = finalBooking.toJSON ? finalBooking.toJSON() : finalBooking;
    return {
      ...bData,
      id: bData.bookingId,
      _id: bData.id,
    };
  }

  /**
   * Update booking status only.
   */
  async updateBookingStatus(bookingId, status, { tenantId, environmentId }) {
    if (!status) throw new BadRequestError("Status required");

    const booking = await bookingRepository.findByBookingId(bookingId, { tenantId, environmentId });
    if (!booking) throw new NotFoundError("Booking");

    const updatePayload = { status };
    if (status === "Closed" && !booking.billNumber) {
      updatePayload.billNumber = await this.generateNextBillNumber(tenantId, environmentId);
      updatePayload.invoiceStatus = "Generated";
    } else if (status !== "Closed" && booking.billNumber) {
      updatePayload.billNumber = null;
    }

    const updated = await bookingRepository.update(booking, updatePayload);

    let waitlistMatches = [];
    if (status === "Cancelled" && booking.date) {
      try {
        const { Enquiry, Customer } = require("../models");
        const { Op } = require("sequelize");
        // Find matching waitlisted enquiries
        waitlistMatches = await Enquiry.findAll({
          where: {
            tenantId,
            environmentId,
            isWaitlisted: true,
            tentativeDate: booking.date,
            waitlistStatus: { [Op.in]: ["Waiting", "Date Released", "Contacted"] },
            ...(booking.hall ? { hallPreference: booking.hall } : {})
          },
          include: [{ model: Customer, attributes: ["id", "name", "phone", "email"] }],
          order: [["budget", "DESC"], ["createdAt", "ASC"]]
        });

        // Update their waitlistStatus to Date Released
        if (waitlistMatches.length > 0) {
          const matchIds = waitlistMatches.map(m => m.id);
          await Enquiry.update(
            { waitlistStatus: "Date Released" },
            { where: { id: { [Op.in]: matchIds }, tenantId, environmentId } }
          );
        }
      } catch (err) {
        console.error("Smart Date Recovery match error:", err);
      }
    }

    return { 
      id: updated.bookingId, 
      status: updated.status,
      dateReleased: status === "Cancelled" ? booking.date : null,
      hall: booking.hall,
      waitlistMatches: waitlistMatches.map(m => m.toJSON ? m.toJSON() : m)
    };
  }

  /**
   * Delete a booking.
   */
  async deleteBooking(bookingId, { tenantId, environmentId }) {
    const booking = await bookingRepository.findByBookingId(bookingId, { tenantId, environmentId });
    if (!booking) throw new NotFoundError("Booking");

    // Manually delete related accounting records (Expenses, Journals, Vouchers)
    // because they are not configured with ON DELETE CASCADE in the associations.
    // (Payments, Receipts, Agreements, Jobs DO have CASCADE and will be deleted automatically)
    const { Expense, JournalEntry, Voucher, Payment, Receipt, Job, Agreement, AgreementVersion } = require("../models");
    
    await Expense.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    await JournalEntry.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    await Voucher.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    
    await Receipt.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    await Payment.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });

    try {
      await AgreementVersion.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
      await Agreement.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
      await Job.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    } catch (e) {}

    // ── Check for Smart Date Recovery waitlist matches ──
    let waitlistMatches = [];
    if (booking.date) {
      try {
        const { Enquiry, Customer } = require("../models");
        const { Op } = require("sequelize");
        waitlistMatches = await Enquiry.findAll({
          where: {
            tenantId,
            environmentId,
            isWaitlisted: true,
            tentativeDate: booking.date,
            waitlistStatus: { [Op.in]: ["Waiting", "Date Released", "Contacted"] },
            ...(booking.hall ? { hallPreference: booking.hall } : {})
          },
          include: [{ model: Customer, attributes: ["id", "name", "phone", "email"] }],
          order: [["budget", "DESC"], ["createdAt", "ASC"]]
        });

        if (waitlistMatches.length > 0) {
          const matchIds = waitlistMatches.map(m => m.id);
          await Enquiry.update(
            { waitlistStatus: "Date Released" },
            { where: { id: { [Op.in]: matchIds }, tenantId, environmentId } }
          );
        }
      } catch (err) {
        console.error("Smart Date Recovery error during delete:", err);
      }
    }

    // Now delete the booking itself using the correct repository method
    const deleted = await bookingRepository.deleteByBookingId(bookingId, { tenantId, environmentId });
    if (!deleted) throw new NotFoundError("Booking");
    return { 
      message: "Booking deleted successfully", 
      id: bookingId,
      dateReleased: booking.date,
      hall: booking.hall,
      waitlistMatches: waitlistMatches.map(m => m.toJSON ? m.toJSON() : m)
    };
  }

  /**
   * Helper: Generate next sequential official Tax Billing Number for a tenant & environment.
   * Strictly invoked ONLY when a booking transitions to 'Closed' or when final Tax Invoice is generated.
   */
  async generateNextBillNumber(tenantId, environmentId) {
    const { Booking, Settings } = require("../models");
    const { Op } = require("sequelize");

    let prefix = "BILL";
    if (Settings) {
      const settings = await Settings.findOne({ where: { tenantId, environmentId } });
      if (settings) {
        if (settings.billPrefix) {
          prefix = settings.billPrefix;
        } else if (settings.bookingPrefix) {
          prefix = settings.bookingPrefix;
        }
      }
    }

    // Find all closed bookings with a billNumber starting with prefix for this tenant & environment
    const billedBookings = await Booking.findAll({
      where: {
        tenantId,
        environmentId,
        status: "Closed",
        billNumber: { [Op.like]: `${prefix}%` },
      },
      attributes: ["billNumber"],
      paranoid: false,
    });

    let maxNum = 0;
    for (const b of billedBookings) {
      if (b.billNumber && b.billNumber.startsWith(prefix)) {
        const numPart = b.billNumber.substring(prefix.length);
        const match = numPart.match(/\d+/);
        if (match) {
          const val = parseInt(match[0], 10);
          if (!isNaN(val) && val > maxNum) {
            maxNum = val;
          }
        }
      }
    }

    const nextNum = maxNum + 1;
    return `${prefix}${String(nextNum).padStart(3, "0")}`;
  }

  /**
   * Generate Final Tax Invoice
   */
  async generateInvoice(idParam, { tenantId, environmentId }) {
    const whereCondition = isNaN(idParam) ? { bookingId: idParam } : { id: idParam };
    
    const booking = await bookingRepository.findOneOrFail({
      tenantId, environmentId,
      where: whereCondition,
      resourceName: "Booking",
    });

    const realBookingId = booking.id;

    const { Payment } = require("../models");
    const payments = await Payment.findAll({ where: { bookingId: realBookingId, tenantId, environmentId } });
    const totalPaid = payments.filter(p => p.status === "Completed").reduce((s, p) => s + p.amount, 0);
    const outstanding = booking.totalAmount - totalPaid;

    if (outstanding > 0) {
      throw new Error("Cannot generate final invoice while outstanding balance exists.");
    }

    let billNumber = booking.billNumber;
    if (!billNumber) {
      billNumber = await this.generateNextBillNumber(tenantId, environmentId);
    }

    const updated = await bookingRepository.update(booking, {
      invoiceStatus: "Generated",
      status: "Closed", // Mark Financially Closed
      billNumber,
    });

    return updated;
  }
  /**
   * Safe Delete — handles financial cleanup before deletion.
   * Accepts options: { reason, refundAction, refundAccount, expenseAction, deletedBy }
   *
   * refundAction: "refund" | "writeOff" | "alreadyRefunded"
   * refundAccount: "Cash" | "Bank" (only when refundAction = "refund")
   * expenseAction: "delete" | "unlink"
   * collectionAction: "delete" | "keep"
   */
  async safeDeleteBooking(bookingId, { tenantId, environmentId, reason, refundAction, refundAccount, expenseAction, deletedBy, enquiryAction, customerAction, collectionAction }) {
    const booking = await bookingRepository.findByBookingId(bookingId, { tenantId, environmentId });
    if (!booking) throw new NotFoundError("Booking");

    if (!reason) throw new BadRequestError("Deletion reason is required");

    const { Expense, JournalEntry, Voucher, Payment, Receipt, CashBook, BankBook, Enquiry, Customer, Booking } = require("../models");
    const { Op } = require("sequelize");

    // ── Handle CRM actions before deleting booking ──
    if (booking.enquiryId && enquiryAction) {
      if (enquiryAction === "delete") {
        await Enquiry.destroy({ where: { id: booking.enquiryId, tenantId, environmentId } });
      } else if (enquiryAction === "revert") {
        await Enquiry.update(
          { status: "Interested", leadScore: "Hot" },
          { where: { id: booking.enquiryId, tenantId, environmentId } }
        );
      }
    }

    if (booking.customerId && customerAction === "delete") {
      const otherBookingsCount = await Booking.count({
        where: { customerId: booking.customerId, tenantId, environmentId, id: { [Op.ne]: booking.id } }
      });
      if (otherBookingsCount === 0) {
        await Customer.destroy({ where: { id: booking.customerId, tenantId, environmentId } });
      }
    }

    const payments = await Payment.findAll({ where: { bookingId: booking.id, tenantId, environmentId } });
    const totalPaid = payments.filter(p => p.status === "Completed").reduce((s, p) => s + p.amount, 0);
    const expenses = await Expense.findAll({ where: { bookingId: booking.id, tenantId, environmentId } });

    // ── Handle refund action ──
    if (totalPaid > 0 && refundAction === "refund") {
      const cashBookRepo = require("../repositories/cashBook.repository");
      const bankBookRepo = require("../repositories/bankBook.repository");
      
      const refundNote = `Refund for deleted booking ${booking.bookingId} — ${reason}`;
      if (refundAccount === "Bank") {
        const bankBal = await bankBookRepo.getLatestBalance({ tenantId, environmentId });
        await bankBookRepo.create({
          tenantId, environmentId,
          date: new Date(),
          description: refundNote,
          transactionType: "Booking Refund",
          referenceId: booking.id,
          referenceType: "Booking",
          bankIn: 0,
          bankOut: totalPaid,
          balance: bankBal - totalPaid,
          createdBy: deletedBy,
        });
      } else {
        const cashBal = await cashBookRepo.getLatestBalance({ tenantId, environmentId });
        await cashBookRepo.create({
          tenantId, environmentId,
          date: new Date(),
          description: refundNote,
          transactionType: "Booking Refund",
          referenceId: booking.id,
          referenceType: "Booking",
          cashIn: 0,
          cashOut: totalPaid,
          balance: cashBal - totalPaid,
          createdBy: deletedBy,
        });
      }
    }

    // ── Handle expenses ──
    if (expenses.length > 0) {
      if (expenseAction === "unlink") {
        // Keep expenses but unlink from this booking
        await Expense.update(
          { bookingId: null, notes: `[Unlinked from deleted booking ${booking.bookingId}] ${reason}` },
          { where: { bookingId: booking.id, tenantId, environmentId } }
        );
      } else {
        // Default: delete expenses
        await Expense.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
      }
    }

    // ── Clean up accounting records ──
    await JournalEntry.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    await Voucher.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });

    // ── Handle collection history ──
    // We explicitly handle these because ON DELETE CASCADE might not be active at the DB schema level.
    if (collectionAction === "keep") {
      // Keep collection records but unlink from this booking
      await Receipt.update(
        { bookingId: null },
        { where: { bookingId: booking.id, tenantId, environmentId } }
      );
      await Payment.update(
        { bookingId: null, notes: require("sequelize").literal(`CONCAT(notes, '\n[Unlinked from deleted booking ${booking.bookingId}]')`) },
        { where: { bookingId: booking.id, tenantId, environmentId } }
      );
    } else {
      // Default: delete all collection records
      await Receipt.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
      await Payment.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    }
    
    try {
      const { Job, Agreement, AgreementVersion } = require("../models");
      await AgreementVersion.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
      await Agreement.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
      await Job.destroy({ where: { bookingId: booking.id, tenantId, environmentId } });
    } catch (e) {
      console.warn("Could not explicitly delete Jobs/Agreements", e);
    }

    // ── Check for Smart Date Recovery waitlist matches ──
    let waitlistMatches = [];
    if (booking.date) {
      try {
        const { Enquiry, Customer } = require("../models");
        waitlistMatches = await Enquiry.findAll({
          where: {
            tenantId,
            environmentId,
            isWaitlisted: true,
            tentativeDate: booking.date,
            waitlistStatus: { [Op.in]: ["Waiting", "Date Released", "Contacted"] },
            ...(booking.hall ? { hallPreference: booking.hall } : {})
          },
          include: [{ model: Customer, attributes: ["id", "name", "phone", "email"] }],
          order: [["budget", "DESC"], ["createdAt", "ASC"]]
        });

        if (waitlistMatches.length > 0) {
          const matchIds = waitlistMatches.map(m => m.id);
          await Enquiry.update(
            { waitlistStatus: "Date Released" },
            { where: { id: { [Op.in]: matchIds }, tenantId, environmentId } }
          );
        }
      } catch (err) {
        console.error("Smart Date Recovery error during safe delete:", err);
      }
    }

    // ── Delete the booking ──
    const deleted = await bookingRepository.deleteByBookingId(bookingId, { tenantId, environmentId });
    if (!deleted) throw new NotFoundError("Booking");

    return {
      message: "Booking deleted successfully",
      id: bookingId,
      dateReleased: booking.date,
      hall: booking.hall,
      refundProcessed: totalPaid > 0 && refundAction === "refund",
      refundAmount: totalPaid > 0 && refundAction === "refund" ? totalPaid : 0,
      expensesHandled: expenses.length,
      waitlistMatches: waitlistMatches.map(m => m.toJSON ? m.toJSON() : m)
    };
  }

  /**
   * Adjust total amount of a booking (post-settlement or any stage).
   * Generates balanced double-entry accounting records:
   * - If reduced: Debit Revenue (3001), Debit Taxes (2004) [if taxes exist], Credit Customer Outstanding (1005).
   * - If increased: Debit Customer Outstanding (1005), Credit Revenue (3001), Credit Taxes (2004) [if taxes exist].
   * Updates AccountStatement for running customer balance.
   * If invoice was already 'Generated', marks invoiceStatus as 'Revised'.
   * If handleImmediate is chosen:
   *   - If reduction: optionally pays refund immediately.
   *   - If increase: optionally collects payment immediately.
   */
  async adjustAmount(bookingIdParam, data, { tenantId, environmentId, userId, userName }) {
    let booking = await bookingRepository.findByBookingId(bookingIdParam, { tenantId, environmentId });
    if (!booking && !isNaN(Number(bookingIdParam))) {
      booking = await bookingRepository.findById(Number(bookingIdParam), { tenantId, environmentId });
    }
    if (!booking) {
      throw new NotFoundError("Booking");
    }

    const adjustmentAmount = Math.round(Number(data.amount));
    if (!adjustmentAmount || adjustmentAmount <= 0) {
      throw new BadRequestError("Adjustment amount must be a positive number");
    }

    const type = data.type; // 'reduce' | 'increase'
    if (!["reduce", "increase"].includes(type)) {
      throw new BadRequestError("Adjustment type must be either 'reduce' or 'increase'");
    }

    const reason = (data.reason || "").trim();
    if (!reason) {
      throw new BadRequestError("Adjustment reason is required");
    }

    const oldTotal = Number(booking.totalAmount) || 0;
    const delta = type === "reduce" ? -adjustmentAmount : adjustmentAmount;
    const newTotal = oldTotal + delta;

    if (newTotal < 0) {
      throw new BadRequestError(`Adjusted total amount (₹${newTotal}) cannot be negative`);
    }

    // Auto-heal missing customerId if needed
    if (!booking.customerId) {
      try {
        const { customer } = await customerService.findOrCreateCustomer({
          name: booking.customerName || "Customer",
          phone: booking.phone || ""
        }, { tenantId, environmentId, createdBy: userId });
        booking.customerId = customer.id;
        await booking.save({ hooks: false });
      } catch (err) {
        console.error("Auto-heal customer failed:", err);
      }
    }

    // Proportional tax calculation if tax percentage / taxes exist
    let oldTax = Number(booking.taxes) || 0;
    let newTax = oldTax;
    let taxDelta = 0;
    let revenueDelta = Math.abs(delta);

    if (oldTotal > 0 && oldTax > 0) {
      const taxRatio = oldTax / oldTotal;
      newTax = Math.round(newTotal * taxRatio);
      taxDelta = Math.abs(newTax - oldTax);
      revenueDelta = Math.abs(delta) - taxDelta;
    }

    return await sequelize.transaction(async (t) => {
      // 1. Post double-entry journal entry
      const outstandingAcct = await ChartOfAccount.findOne({ where: { code: "1005", tenantId, environmentId }, transaction: t });
      const revenueAcct = await ChartOfAccount.findOne({ where: { code: "3001", tenantId, environmentId }, transaction: t });
      const taxesAcct = await ChartOfAccount.findOne({ where: { code: "2004", tenantId, environmentId }, transaction: t });

      if (!outstandingAcct || !revenueAcct) {
        throw new BadRequestError("Required accounting Chart of Accounts (1005, 3001) not configured");
      }

      const journalLines = [];
      const journalDesc = `Amount Adjustment (${type === "reduce" ? "Credit Note" : "Debit Note"}): ${reason} - Booking #${booking.bookingId}`;

      if (type === "reduce") {
        // Revenue decreases (Debit), Outstanding decreases (Credit)
        journalLines.push({ accountId: revenueAcct.id, debit: revenueDelta, credit: 0 });
        if (taxDelta > 0 && taxesAcct) {
          journalLines.push({ accountId: taxesAcct.id, debit: taxDelta, credit: 0 });
        }
        journalLines.push({ accountId: outstandingAcct.id, debit: 0, credit: Math.abs(delta) });
      } else {
        // Outstanding increases (Debit), Revenue increases (Credit)
        journalLines.push({ accountId: outstandingAcct.id, debit: Math.abs(delta), credit: 0 });
        journalLines.push({ accountId: revenueAcct.id, debit: 0, credit: revenueDelta });
        if (taxDelta > 0 && taxesAcct) {
          journalLines.push({ accountId: taxesAcct.id, debit: 0, credit: taxDelta });
        }
      }

      await accountingEngine.postJournal({
        tenantId,
        environmentId,
        date: data.adjustmentDate ? new Date(data.adjustmentDate) : new Date(),
        description: journalDesc,
        lines: journalLines,
        sourceModule: "BookingAdjustment",
        sourceId: booking.id,
        bookingId: booking.id,
        customerId: booking.customerId,
        createdBy: userId,
      }, t);

      // 2. Update Customer Statement (AccountStatement)
      if (booking.customerId) {
        const currentBalance = await accountStatementRepo.getLatestBalance(
          { tenantId, environmentId, customerId: booking.customerId },
          t
        );
        const newBalance = type === "reduce" ? (currentBalance - Math.abs(delta)) : (currentBalance + Math.abs(delta));

        await accountStatementRepo.create({
          tenantId,
          environmentId,
          customerId: booking.customerId,
          date: data.adjustmentDate ? new Date(data.adjustmentDate) : new Date(),
          description: `Adjustment (${type === "reduce" ? "Credit Note" : "Debit Note"}): ${reason}`,
          transactionType: type === "reduce" ? "Amount Reduction" : "Additional Charge",
          referenceId: booking.id,
          referenceType: "Booking",
          debit: type === "increase" ? Math.abs(delta) : 0,
          credit: type === "reduce" ? Math.abs(delta) : 0,
          balance: newBalance,
          createdBy: userId,
        }, { transaction: t });
      }

      // 3. Update Booking object
      booking.totalAmount = newTotal;
      booking.taxes = newTax;
      if (type === "reduce") {
        booking.discount = (Number(booking.discount) || 0) + Math.abs(delta);
      }
      if (booking.invoiceStatus === "Generated") {
        booking.invoiceStatus = "Revised";
      }
      const noteAppend = `\n[${new Date().toLocaleDateString()}] Amount adjusted by ₹${adjustmentAmount.toLocaleString()} (${type.toUpperCase()}): ${reason}${userName ? ` by ${userName}` : ""}`;
      booking.notes = (booking.notes || "") + noteAppend;

      await booking.save({ transaction: t, hooks: false });

      // 4. Handle immediate payment or refund if requested
      let immediateResult = null;
      if (data.handleImmediate) {
        if (type === "reduce") {
          immediateResult = await this._processRefundInternal({
            booking,
            amount: adjustmentAmount,
            paymentMode: data.paymentMode || "Cash",
            referenceNumber: data.referenceNumber,
            notes: `Immediate refund for amount reduction: ${reason}`,
            refundDate: data.adjustmentDate,
            tenantId,
            environmentId,
            userId,
            transaction: t,
          });
        } else if (type === "increase") {
          immediateResult = await this._processPaymentInternal({
            booking,
            amount: adjustmentAmount,
            paymentMode: data.paymentMode || "Cash",
            referenceNumber: data.referenceNumber,
            notes: `Immediate payment for additional charges: ${reason}`,
            paymentDate: data.adjustmentDate,
            tenantId,
            environmentId,
            userId,
            transaction: t,
          });
        }
      }

      return {
        booking,
        adjustment: {
          type,
          amount: adjustmentAmount,
          oldTotal,
          newTotal,
          reason,
          invoiceStatus: booking.invoiceStatus,
          immediateResult,
        }
      };
    });
  }

  /**
   * Standalone refund issue (e.g., when refundDue > 0 on a settled booking).
   */
  async issueRefund(bookingIdParam, data, { tenantId, environmentId, userId, userName }) {
    let booking = await bookingRepository.findByBookingId(bookingIdParam, { tenantId, environmentId });
    if (!booking && !isNaN(Number(bookingIdParam))) {
      booking = await bookingRepository.findById(Number(bookingIdParam), { tenantId, environmentId });
    }
    if (!booking) {
      throw new NotFoundError("Booking");
    }

    const refundAmt = Math.round(Number(data.amount));
    if (!refundAmt || refundAmt <= 0) {
      throw new BadRequestError("Refund amount must be a positive number");
    }

    // Auto-heal missing customerId if needed
    if (!booking.customerId) {
      try {
        const { customer } = await customerService.findOrCreateCustomer({
          name: booking.customerName || "Customer",
          phone: booking.phone || ""
        }, { tenantId, environmentId, createdBy: userId });
        booking.customerId = customer.id;
        await booking.save({ hooks: false });
      } catch (err) {
        console.error("Auto-heal customer failed:", err);
      }
    }

    return await sequelize.transaction(async (t) => {
      const result = await this._processRefundInternal({
        booking,
        amount: refundAmt,
        paymentMode: data.paymentMode || "Cash",
        referenceNumber: data.referenceNumber,
        notes: data.notes || `Refund issued for Booking #${booking.bookingId}`,
        refundDate: data.date,
        tenantId,
        environmentId,
        userId,
        transaction: t,
      });

      const noteAppend = `\n[${new Date().toLocaleDateString()}] Refund of ₹${refundAmt.toLocaleString()} issued via ${data.paymentMode || "Cash"}${userName ? ` by ${userName}` : ""}`;
      booking.notes = (booking.notes || "") + noteAppend;
      await booking.save({ transaction: t, hooks: false });

      return {
        booking,
        refund: result,
      };
    });
  }

  /**
   * Internal helper to record a refund payout inside an existing transaction.
   */
  async _processRefundInternal({ booking, amount, paymentMode, referenceNumber, notes, refundDate, tenantId, environmentId, userId, transaction }) {
    const refundAmt = Math.round(Number(amount));
    if (!refundAmt || refundAmt <= 0) return null;

    const mode = paymentMode || "Cash";
    const date = refundDate ? new Date(refundDate) : new Date();

    // 1. Create Payment record with negative amount so totalPaid decreases cleanly
    const payment = await paymentRepository.create({
      tenantId,
      environmentId,
      bookingId: booking.id,
      customerId: booking.customerId,
      amount: -Math.abs(refundAmt),
      paymentMode: mode,
      referenceNumber: referenceNumber || "",
      paymentDate: date.toISOString(),
      status: "Completed",
      notes: notes || "Refund payout to customer",
      createdBy: userId,
    }, { transaction });

    // 2. Generate Receipt / Refund Voucher record
    const receipt = await Receipt.create({
      tenantId,
      environmentId,
      paymentId: payment.id,
      bookingId: booking.id,
      customerId: booking.customerId,
      receiptDate: date.toISOString(),
      amount: -Math.abs(refundAmt),
      status: "Generated",
      createdBy: userId,
    }, { transaction });

    // 3. Update Cash/Bank Book (money leaving business)
    if (mode === "Cash") {
      const cashBal = await cashBookRepo.getLatestBalance({ tenantId, environmentId }, transaction);
      await cashBookRepo.create({
        tenantId,
        environmentId,
        date,
        description: `Refund Paid: ${notes || ''} (Booking #${booking.bookingId})`,
        transactionType: "Booking Refund",
        referenceId: payment.id,
        referenceType: "Payment",
        cashIn: 0,
        cashOut: Math.abs(refundAmt),
        balance: cashBal - Math.abs(refundAmt),
        createdBy: userId,
      }, { transaction });
    } else {
      const bankBal = await bankBookRepo.getLatestBalance({ tenantId, environmentId }, transaction);
      await bankBookRepo.create({
        tenantId,
        environmentId,
        date,
        description: `Refund Paid via ${mode}: ${notes || ''} (Booking #${booking.bookingId})`,
        transactionType: `Refund - ${mode}`,
        referenceId: payment.id,
        referenceType: "Payment",
        bankIn: 0,
        bankOut: Math.abs(refundAmt),
        balance: bankBal - Math.abs(refundAmt),
        createdBy: userId,
      }, { transaction });
    }

    // 4. Update Customer Statement (AccountStatement)
    if (booking.customerId) {
      const currentBalance = await accountStatementRepo.getLatestBalance(
        { tenantId, environmentId, customerId: booking.customerId },
        transaction
      );
      await accountStatementRepo.create({
        tenantId,
        environmentId,
        customerId: booking.customerId,
        date,
        description: `Refund Paid (${mode}): ${notes || ''}`,
        transactionType: "Refund Paid",
        referenceId: payment.id,
        referenceType: "Payment",
        debit: Math.abs(refundAmt),
        credit: 0,
        balance: currentBalance + Math.abs(refundAmt),
        createdBy: userId,
      }, { transaction });
    }

    // 5. Post Double-Entry Journal for Refund
    const assetCode = mode === "Cash" ? "1001" : "1002";
    const assetAcct = await ChartOfAccount.findOne({ where: { code: assetCode, tenantId, environmentId }, transaction });
    const outstandingAcct = await ChartOfAccount.findOne({ where: { code: "1005", tenantId, environmentId }, transaction });

    if (assetAcct && outstandingAcct) {
      await accountingEngine.postJournal({
        tenantId,
        environmentId,
        date,
        description: `Refund Paid via ${mode} - ${booking.customerName} (Booking #${booking.bookingId})`,
        lines: [
          { accountId: outstandingAcct.id, debit: Math.abs(refundAmt), credit: 0 },
          { accountId: assetAcct.id, debit: 0, credit: Math.abs(refundAmt) },
        ],
        sourceModule: "Refund",
        sourceId: payment.id,
        bookingId: booking.id,
        customerId: booking.customerId,
        createdBy: userId,
      }, transaction);
    }

    // 6. Update booking.advance
    booking.advance = Math.max(0, (Number(booking.advance) || 0) - Math.abs(refundAmt));
    await booking.save({ transaction, hooks: false });

    return { payment, receipt };
  }

  /**
   * Internal helper to record an immediate payment collection inside an existing transaction.
   */
  async _processPaymentInternal({ booking, amount, paymentMode, referenceNumber, notes, paymentDate, tenantId, environmentId, userId, transaction }) {
    const payAmt = Math.round(Number(amount));
    if (!payAmt || payAmt <= 0) return null;

    const mode = paymentMode || "Cash";
    const date = paymentDate ? new Date(paymentDate) : new Date();

    const payment = await paymentRepository.create({
      tenantId,
      environmentId,
      bookingId: booking.id,
      customerId: booking.customerId,
      amount: payAmt,
      paymentMode: mode,
      referenceNumber: referenceNumber || "",
      paymentDate: date.toISOString(),
      status: "Completed",
      notes: notes || "Payment collected",
      createdBy: userId,
    }, { transaction });

    const receipt = await Receipt.create({
      tenantId,
      environmentId,
      paymentId: payment.id,
      bookingId: booking.id,
      customerId: booking.customerId,
      receiptDate: date.toISOString(),
      amount: payAmt,
      status: "Generated",
      createdBy: userId,
    }, { transaction });

    if (mode === "Cash") {
      const cashBal = await cashBookRepo.getLatestBalance({ tenantId, environmentId }, transaction);
      await cashBookRepo.create({
        tenantId,
        environmentId,
        date,
        description: `Payment Received: ${notes || ''} (Booking #${booking.bookingId})`,
        transactionType: "Payment Received",
        referenceId: payment.id,
        referenceType: "Payment",
        cashIn: payAmt,
        cashOut: 0,
        balance: cashBal + payAmt,
        createdBy: userId,
      }, { transaction });
    } else {
      const bankBal = await bankBookRepo.getLatestBalance({ tenantId, environmentId }, transaction);
      await bankBookRepo.create({
        tenantId,
        environmentId,
        date,
        description: `Payment Received via ${mode}: ${notes || ''} (Booking #${booking.bookingId})`,
        transactionType: mode,
        referenceId: payment.id,
        referenceType: "Payment",
        bankIn: payAmt,
        bankOut: 0,
        balance: bankBal + payAmt,
        createdBy: userId,
      }, { transaction });
    }

    if (booking.customerId) {
      const currentBalance = await accountStatementRepo.getLatestBalance(
        { tenantId, environmentId, customerId: booking.customerId },
        transaction
      );
      await accountStatementRepo.create({
        tenantId,
        environmentId,
        customerId: booking.customerId,
        date,
        description: `Payment Received (${mode}): ${notes || ''}`,
        transactionType: "Payment Received",
        referenceId: payment.id,
        referenceType: "Payment",
        debit: 0,
        credit: payAmt,
        balance: currentBalance - payAmt,
        createdBy: userId,
      }, { transaction });
    }

    const assetCode = mode === "Cash" ? "1001" : "1002";
    const assetAcct = await ChartOfAccount.findOne({ where: { code: assetCode, tenantId, environmentId }, transaction });
    const outstandingAcct = await ChartOfAccount.findOne({ where: { code: "1005", tenantId, environmentId }, transaction });

    if (assetAcct && outstandingAcct) {
      await accountingEngine.postJournal({
        tenantId,
        environmentId,
        date,
        description: `Payment Received via ${mode} - ${booking.customerName} (Booking #${booking.bookingId})`,
        lines: [
          { accountId: assetAcct.id, debit: payAmt, credit: 0 },
          { accountId: outstandingAcct.id, debit: 0, credit: payAmt },
        ],
        sourceModule: "Payment",
        sourceId: payment.id,
        bookingId: booking.id,
        customerId: booking.customerId,
        createdBy: userId,
      }, transaction);
    }

    booking.advance = (Number(booking.advance) || 0) + payAmt;
    await booking.save({ transaction, hooks: false });

    return { payment, receipt };
  }
}

module.exports = new BookingService();

