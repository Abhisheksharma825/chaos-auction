
const socket = io();

// ==========================================
// HTML ELEMENTS
// ==========================================

const playerName = document.getElementById("playerName");
const roomCode = document.getElementById("roomCode");
const message = document.getElementById("message");

const createBtn = document.getElementById("createBtn");
const joinBtn = document.getElementById("joinBtn");

const lobby = document.getElementById("lobby");
const displayCode = document.getElementById("displayCode");
const playerList = document.getElementById("playerList");
const playerCount = document.getElementById("playerCount");

const startAuctionBtn = document.getElementById("startAuctionBtn");

const auction = document.getElementById("auction");
const auctionItem = document.getElementById("auctionItem");
const timer = document.getElementById("timer");
const currentBid = document.getElementById("currentBid");
const highestBidder = document.getElementById("highestBidder");
const bidBtn = document.getElementById("bidBtn");
const bidMessage = document.getElementById("bidMessage");
const auctionResult = document.getElementById("auctionResult");

// CHAOS CARDS

const bluffBtn = document.getElementById("bluffBtn");
const freezeBtn = document.getElementById("freezeBtn");
const stealBtn = document.getElementById("stealBtn");
const doubleBtn = document.getElementById("doubleBtn");

const cardTarget = document.getElementById("cardTarget");
const cardMessage = document.getElementById("cardMessage");

const copyCodeBtn = document.getElementById("copyCodeBtn");

// MARKET EVENTS

const marketEvent = document.getElementById("marketEvent");
const eventName = document.getElementById("eventName");
const eventDescription = document.getElementById("eventDescription");
const roundNumber = document.getElementById("roundNumber");

// ITEM ESTIMATE

const itemEstimate = document.getElementById("itemEstimate");
const estimateWarning = document.getElementById("estimateWarning");

// ==========================================
// GAME VARIABLES
// ==========================================

let currentRoomCode = null;
let currentPlayers = [];

let auctionActive = false;
let nextBid = 100;
let isHost = false;

let playerCards = {
    bluff: false,
    freeze: false,
    steal: false,
    doubleDown: false
};

// ==========================================
// CHAOS CARD MANAGEMENT
// ==========================================

function setChaosCardsEnabled(enabled) {
    bluffBtn.disabled = !enabled || !playerCards.bluff;
    freezeBtn.disabled = !enabled || !playerCards.freeze;
    stealBtn.disabled = !enabled || !playerCards.steal;
    doubleBtn.disabled = !enabled || !playerCards.doubleDown;
}

function updateCardInventory(data) {
    if (!data || !data.cards) return;

    playerCards = data.cards;

    setChaosCardsEnabled(auctionActive);
}

function useChaosCard(cardName, button) {
    if (!auctionActive || button.disabled) return;

    let targetId = "";

    if (cardName === "freeze" || cardName === "steal") {
        targetId = cardTarget.value;

        if (!targetId) {
            cardMessage.textContent = "Select an opponent first!";
            return;
        }
    }

    button.disabled = true;
    cardMessage.textContent = "Activating " + cardName.toUpperCase() + "...";

    socket.emit("useChaosCard", {
        card: cardName,
        targetId: targetId
    }, response => {

        if (!response || !response.success) {
            button.disabled = false;
            cardMessage.textContent =
                response?.message || "Unable to use Chaos Card.";

            return;
        }

        cardMessage.textContent = response.message;
    });
}

// ==========================================
// CREATE ROOM
// ==========================================

createBtn.addEventListener("click", () => {
    const name = playerName.value.trim();

    if (!name) {
        message.textContent = "Enter your name!";
        return;
    }

    socket.emit("createRoom", { name }, response => {
        if (!response || !response.success) {
            message.textContent =
                response?.message || "Unable to create room.";
            return;
        }

        currentRoomCode = response.roomCode;
        isHost = true;

        displayCode.textContent = currentRoomCode;
        lobby.hidden = false;

        message.textContent = "Room created successfully!";
    });
});

// ==========================================
// JOIN ROOM
// ==========================================

joinBtn.addEventListener("click", () => {
    const name = playerName.value.trim();
    const code = roomCode.value.trim();

    if (!name) {
        message.textContent = "Enter your name!";
        return;
    }

    if (!code) {
        message.textContent = "Enter room code!";
        return;
    }

    socket.emit("joinRoom", { name, code }, response => {
        if (!response || !response.success) {
            message.textContent =
                response?.message || "Unable to join room.";
            return;
        }

        currentRoomCode = response.roomCode;
        isHost = false;

        displayCode.textContent = currentRoomCode;
        lobby.hidden = false;

        message.textContent = "Successfully joined!";
    });
});

// ==========================================
// UPDATE LOBBY
// ==========================================

socket.on("lobbyUpdate", data => {
    if (data.roomCode !== currentRoomCode) return;

    currentPlayers = data.players;

    isHost = data.hostId === socket.id;

    playerList.innerHTML = "";

    data.players.forEach((player, index) => {
        const card = document.createElement("div");
        card.className = "player-card";

        const name = document.createElement("span");
        name.textContent = `${index + 1}. ${player.name}`;

        const coins = document.createElement("span");
        coins.textContent = `🪙 ${player.coins}`;

        const score = document.createElement("span");
        score.textContent = `Score: ${player.score}`;

        card.appendChild(name);
        card.appendChild(coins);
        card.appendChild(score);

        playerList.appendChild(card);
    });

    playerCount.textContent =
        `Players: ${data.players.length}/8`;

    startAuctionBtn.hidden =
        !isHost || auctionActive;

    // Update opponent dropdown

    cardTarget.innerHTML =
        '<option value="">Choose a player</option>';

    currentPlayers.forEach(player => {
        if (player.id !== socket.id) {
            const option = document.createElement("option");

            option.value = player.id;
            option.textContent = player.name;

            cardTarget.appendChild(option);
        }
    });
});

// ==========================================
// PLAYER CARD INVENTORY
// ==========================================

socket.on("playerCards", data => {
    updateCardInventory(data);
});

// ==========================================
// START AUCTION / NEXT ROUND
// ==========================================

startAuctionBtn.addEventListener("click", () => {
    socket.emit("startAuction", response => {
        if (!response || !response.success) {
            message.textContent =
                response?.message || "Unable to start auction.";
        }
    });
});

// ==========================================
// MARKET EVENT
// ==========================================

socket.on("marketEvent", data => {
    if (marketEvent) {
        marketEvent.hidden = false;
    }

    if (eventName) {
        eventName.textContent = data.name;
    }

    if (eventDescription) {
        eventDescription.textContent = data.description;
    }

    if (roundNumber) {
        roundNumber.textContent =
            `${data.round} / ${data.totalRounds}`;
    }

    if (message) {
        message.textContent = `ROUND ${data.round}: ${data.name}`;
    }
});

// ==========================================
// AUCTION STARTED
// ==========================================

socket.on("auctionStarted", data => {
    auction.hidden = false;

    auctionItem.textContent = data.item;

    timer.textContent = data.duration;

    currentBid.textContent = "0";

    highestBidder.textContent =
        "Waiting for first bid...";

    nextBid = data.startingBid;

    auctionActive = true;

    bidBtn.disabled = false;

    bidBtn.textContent = `BID ${nextBid} COINS`;

    auctionResult.hidden = true;

    bidMessage.textContent = "";

    cardMessage.textContent = "";

    setChaosCardsEnabled(true);

    startAuctionBtn.hidden = true;

    if (roundNumber) {
        roundNumber.textContent =
            `${data.round} / ${data.totalRounds}`;
    }

    if (itemEstimate && data.itemValue !== undefined) {
        itemEstimate.textContent = data.itemValue;
    }
});

// ==========================================
// AUCTION TIMER
// ==========================================

socket.on("auctionTick", data => {
    timer.textContent = data.remaining;
});

// ==========================================
// LIVE BID UPDATE
// ==========================================

socket.on("bidUpdate", data => {
    currentBid.textContent = data.currentBid;

    highestBidder.textContent =
        `Highest bidder: ${data.highestBidder}`;

    nextBid = data.nextBid;

    bidBtn.textContent = `BID ${nextBid} COINS`;
});

// ==========================================
// PLACE BID
// ==========================================

bidBtn.addEventListener("click", () => {
    if (!auctionActive) return;

    socket.emit("placeBid", response => {
        if (!response) {
            bidMessage.textContent = "No response from server.";
            return;
        }

        bidMessage.textContent = response.message;
    });
});

// ==========================================
// ITEM ESTIMATE
// ==========================================

socket.on("itemEstimate", data => {
    if (itemEstimate) {
        itemEstimate.textContent = data.value;
    }

    if (estimateWarning) {
        estimateWarning.textContent = data.isBluff
            ? "⚠️ This estimate may be misleading!"
            : "Verified item information";
    }
});

// ==========================================
// CHAOS CARD ANNOUNCEMENTS
// ==========================================

socket.on("chaosCardUsed", data => {
    cardMessage.textContent = data.message;
});

// ==========================================
// PLAYER FROZEN
// ==========================================

socket.on("playerFrozen", data => {
    bidBtn.disabled = true;

    bidMessage.textContent =
        `❄️ You are frozen for ${data.duration / 1000} seconds!`;
});

// ==========================================
// PLAYER UNFROZEN
// ==========================================

socket.on("playerUnfrozen", () => {
    if (auctionActive) {
        bidBtn.disabled = false;
        bidMessage.textContent = "You can bid again!";
    }
});

// ==========================================
// AUCTION ENDED
// ==========================================

socket.on("auctionEnded", data => {
    auctionActive = false;

    bidBtn.disabled = true;
    bidBtn.textContent = "AUCTION CLOSED";

    setChaosCardsEnabled(false);

    auctionResult.hidden = false;

    if (data.winner) {
        auctionResult.textContent =
            `${data.winner} WON ${data.item} FOR ${data.winningBid} COINS!`;
    } else {
        auctionResult.textContent =
            "NO BIDS! ITEM REMAINS UNSOLD.";
    }

    bidMessage.textContent =
        `Round ${data.round} completed!`;

    // Only host can start next round

    if (data.nextRoundAvailable) {
        startAuctionBtn.hidden = !isHost;
        startAuctionBtn.textContent = "START NEXT ROUND";
    } else {
        startAuctionBtn.hidden = true;
    }
});

// ==========================================
// FINAL LEADERBOARD
// ==========================================

socket.on("gameFinished", data => {
    auctionActive = false;

    setChaosCardsEnabled(false);

    bidBtn.disabled = true;
    startAuctionBtn.hidden = true;

    let leaderboardSection =
        document.getElementById("leaderboardSection");

    // Create leaderboard if HTML section is not present

    if (!leaderboardSection) {
        leaderboardSection = document.createElement("section");

        leaderboardSection.id = "leaderboardSection";
        leaderboardSection.className = "leaderboard-section";

        document.body.appendChild(leaderboardSection);
    }

    leaderboardSection.innerHTML = "";

    const heading = document.createElement("h2");
    heading.textContent = "🏆 FINAL LEADERBOARD";

    leaderboardSection.appendChild(heading);

    if (data.winner) {
        const winner = document.createElement("h3");

        winner.textContent =
            `👑 WINNER: ${data.winner.name}`;

        leaderboardSection.appendChild(winner);
    }

    data.leaderboard.forEach(player => {
        const row = document.createElement("div");

        row.className = "leaderboard-player";

        const rank = document.createElement("span");
        rank.textContent = `#${player.rank}`;

        const name = document.createElement("span");
        name.textContent = player.name;

        const coins = document.createElement("span");
        coins.textContent = `🪙 ${player.coins}`;

        const score = document.createElement("span");
        score.textContent = `Score: ${player.finalScore}`;

        row.appendChild(rank);
        row.appendChild(name);
        row.appendChild(coins);
        row.appendChild(score);

        leaderboardSection.appendChild(row);
    });

    leaderboardSection.scrollIntoView({
        behavior: "smooth"
    });

    message.textContent = "GAME COMPLETED!";
});

// ==========================================
// COPY ROOM CODE
// ==========================================

copyCodeBtn.addEventListener("click", async () => {
    if (!currentRoomCode) return;

    try {
        await navigator.clipboard.writeText(currentRoomCode);

        copyCodeBtn.textContent = "COPIED!";

        setTimeout(() => {
            copyCodeBtn.textContent = "COPY";
        }, 1500);

    } catch (error) {
        message.textContent = "Unable to copy room code.";
    }
});

// ==========================================
// CHAOS CARD BUTTONS
// ==========================================

// BLUFF

bluffBtn.addEventListener("click", () => {
    useChaosCard("bluff", bluffBtn);
});

// FREEZE

freezeBtn.addEventListener("click", () => {
    useChaosCard("freeze", freezeBtn);
});

// STEAL

stealBtn.addEventListener("click", () => {
    useChaosCard("steal", stealBtn);
});

// DOUBLE DOWN

doubleBtn.addEventListener("click", () => {
    useChaosCard("double", doubleBtn);
});

// ==========================================
// INITIAL GAME STATE
// ==========================================

setChaosCardsEnabled(false);

bidBtn.disabled = true;

if (marketEvent) {
    marketEvent.hidden = true;
}
