import { prisma } from '@kiraylink/database';
async function main() {
    try {
        const transactions = await prisma.listingTransaction.findMany({
            include: {
                listing: {
                    select: {
                        id: true,
                        title: true,
                        property_type: true,
                        purpose: true,
                        status: true,
                        sub_city: { select: { name: true } },
                        local_broker: { select: { profile: { select: { full_name: true } } } },
                        owner: { select: { full_name: true } },
                    },
                },
                executed_by: { select: { full_name: true, role: true } },
                payout_requests: {
                    select: {
                        id: true,
                        payout_type: true,
                        status: true,
                        amount: true,
                        payee: { select: { full_name: true, role: true } }
                    },
                },
                payments: {
                    select: { id: true, status: true, amount: true, confirmed_at: true },
                },
            },
            orderBy: { closed_at: 'desc' },
            take: 2,
        });
        console.log(transactions);
    }
    catch (err) {
        console.error(err);
    }
}
main();
